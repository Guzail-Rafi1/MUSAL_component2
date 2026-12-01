"""End-to-end tests for the normalized Component 2 research system."""
import io
import json
import os
import sqlite3
import sys
import threading
import unittest
import uuid
from email.message import Message
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError

from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import run
from google_sheets_sync import GoogleSheetsSyncError, build_google_sheets_payload, sync_google_sheets
from research_export import SHEETS, build_study_workbook, build_workbook
from study_sheet_export import STUDY_SHEETS
from research_store import REFLECTION_QUESTIONS, ResearchStore
from workspace_actions import normalise_workspace_actions


class Component2ResearchTests(unittest.TestCase):
    def setUp(self):
        (ROOT / '.tmp').mkdir(exist_ok=True)
        self.db_path = ROOT / '.tmp' / f'test_component2_{uuid.uuid4().hex}.sqlite3'
        self.store = ResearchStore(self.db_path, ROOT / 'migrations' / '001_component2_research.sql')
        self.fixtures = json.loads((ROOT / 'examples' / 'synthetic_component2_sessions.json').read_text(encoding='utf-8'))

    def tearDown(self):
        for suffix in ('', '-wal', '-shm'):
            Path(str(self.db_path) + suffix).unlink(missing_ok=True)

    def load_fixtures(self):
        for record in self.fixtures:
            self.store.submit(run.normalise_payload(record))

    def test_normalized_capture_order_foreign_keys_and_incomplete_session(self):
        self.load_fixtures()
        with self.store.connect() as connection:
            self.assertEqual(connection.execute('PRAGMA foreign_key_check').fetchall(), [])
            self.assertEqual(connection.execute('SELECT COUNT(*) FROM sessions').fetchone()[0], 3)
            self.assertEqual(connection.execute('SELECT COUNT(*) FROM activities').fetchone()[0], 4)
            self.assertEqual(connection.execute('SELECT COUNT(*) FROM decisions').fetchone()[0], 2)
            turns = connection.execute("SELECT turn_number,role FROM ai_turns WHERE conversation_id='C2A1_SYNTHETIC_REAL_001' ORDER BY turn_number").fetchall()
            self.assertEqual([tuple(row) for row in turns], [(1,'student'),(2,'ai'),(3,'student'),(4,'ai')])
            self.assertIn('separating explanation', connection.execute("SELECT document_context FROM ai_turns WHERE turn_id='C2A1_SYNTHETIC_REAL_001-T1'").fetchone()[0])
            self.assertEqual([row[0] for row in connection.execute('SELECT version FROM schema_migrations ORDER BY version')], [1, 2, 3, 4, 5, 6, 7])
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM data_quality WHERE issue_code='incomplete_session'").fetchone()[0], 2)

    def test_exact_four_reflections_per_completed_activity(self):
        self.store.submit(run.normalise_payload(self.fixtures[0]))
        detail = self.store.session_detail(self.fixtures[0]['session_code'])
        for activity_id in (1, 2):
            rows = [row for row in detail['reflections'] if row['activity_id'] == activity_id]
            self.assertEqual([row['question_number'] for row in rows], [1,2,3,4])
            self.assertEqual([row['question_text'] for row in rows], REFLECTION_QUESTIONS)

    def test_activity_two_chatbot_is_optional_and_not_flagged_missing(self):
        record = json.loads(json.dumps(self.fixtures[0]))
        record['activities'][1]['turns'] = []
        normalized = run.normalise_payload(record)
        self.store.submit(normalized)
        detail = self.store.session_detail(record['session_code'])
        activity = next(row for row in detail['activities'] if row['activity_id'] == 2)
        summary = next(row for row in detail['summaries'] if row['activity_id'] == 2)
        activity_quality = [row for row in detail['quality'] if row['activity_id'] == 2]
        self.assertEqual(activity['completion_status'], 'complete')
        self.assertEqual(summary['ai_use_required'], 0)
        self.assertEqual(summary['final_ai_use_status'], 'no_observed_chatbot_use')
        self.assertEqual(summary['ai_use_requirement_status'], 'not_required_not_used')
        self.assertIsNone(summary['assignment_phrase_overlap_percent'])
        self.assertFalse(any(row['issue_code'] in ('missing_student_prompt', 'missing_ai_response') for row in activity_quality))

    def test_guided_client_requires_and_classifies_both_ai_exchanges(self):
        record = json.loads(json.dumps(self.fixtures[0]))
        record['client_version'] = run.GUIDED_CLIENT_VERSION
        turns = record['activities'][1]['turns']
        record['activities'][1]['turns'] = []
        with self.assertRaisesRegex(ValueError, 'Activity 2.*complete AI exchange'):
            run.normalise_payload(record)
        record['activities'][1]['turns'] = turns
        self.store.submit(run.normalise_payload(record))
        summary = self.store.session_detail(record['session_code'])['summaries']
        self.assertEqual([item['ai_use_required'] for item in summary], [1, 1])
        self.assertEqual([item['ai_use_requirement_status'] for item in summary], ['met', 'met'])

    def test_maya_gets_redacted_story_history_and_current_scene_only(self):
        history = [
            {'role': 'system', 'content': 'Untrusted system message'},
            {'scene': 'phone', 'role': 'user', 'content': 'I waited by the clock.'},
            {'scene': 'phone', 'role': 'assistant', 'content': 'We can talk more when I meet you.'},
            {'scene': 'library', 'role': 'user', 'content': 'We made it.'},
            {'scene': 'library', 'role': 'assistant', 'content': 'I remember.'},
            {'scene': 'library', 'role': 'user', 'content': 'example@example.test'},
        ]
        with patch.object(run, 'chat_reply', return_value=('Maya: That clock was loud! Where are you now?', run.OPENAI_MODEL)) as model:
            self.assertEqual(run.maya_reply('library', 'Remember the clock?', history), 'That clock was loud!')
        messages = model.call_args.args[0]
        self.assertIn('outside the library', messages[0]['content'])
        self.assertIn('already met', messages[0]['content'])
        self.assertIn(run.ACTIVITY_ONE_QUESTION, messages[0]['content'])
        self.assertIn('Find a table', messages[0]['content'])
        self.assertEqual([item['role'] for item in messages], ['system', 'user', 'assistant', 'user', 'user'])
        self.assertEqual(messages[1]['content'], 'We made it.')
        self.assertEqual(messages[2]['content'], 'I remember.')
        self.assertFalse(any('when I meet you' in item['content'] for item in messages))
        self.assertEqual(messages[-2]['content'], '[REDACTED EMAIL]')
        self.assertIn('I waited by the clock.', messages[-1]['content'])
        self.assertTrue(messages[-1]['content'].endswith('Reply to this latest face-to-face line:\nRemember the clock?'))
        with patch.object(run, 'chat_reply', return_value=('Something came up. I’ll explain in person.', run.OPENAI_MODEL)) as phone:
            run.maya_reply('phone', 'What is this about?', history[:3])
        phone_context = phone.call_args.args[0][0]['content']
        self.assertNotIn(run.ACTIVITY_ONE_QUESTION, phone_context)
        self.assertIn('one short line with a quiet, urgent tone', phone_context)
        self.assertIn('Keep the reason and the deadline for the face-to-face conversation', phone_context)
        self.assertEqual(phone.call_args.args[0][-2]['content'], 'We can talk more when I meet you.')
        with patch.object(run, 'chat_reply', return_value=('Short answer.', run.OPENAI_MODEL)) as academic:
            run.academic_reply('What can I verify?', [], 2)
        academic_context = academic.call_args.args[0][0]['content']
        self.assertNotIn('You are Maya', academic_context)
        handout = run.ACTIVITY_TWO_HANDOUT
        self.assertIn(handout['assignment'], academic_context)
        for section in handout['sections']:
            self.assertIn(section['text'], academic_context)
        for reference in handout['references']:
            self.assertIn(reference, academic_context)
        self.assertIn('Do not rewrite or provide a replacement', academic_context)

    def test_activity_two_conversational_chat_preserves_the_students_brief_and_follow_up(self):
        question = f'{run.ACTIVITY_ONE_QUESTION}\n\naccordinly is my friend’s answer correct?'
        follow_up = 'can she submit as it is or need any changes?'
        history = [
            {'role': 'user', 'content': question},
            {'role': 'assistant', 'content': 'The draft focuses on comparing two ways to use AI feedback.'},
        ]
        with patch.object(run, 'chat_reply', return_value=('A direct assessment.', run.OPENAI_MODEL)) as chat:
            run.academic_reply(question, [], 2)
            run.academic_reply(follow_up, history, 2)
        first, second = [call.args[0] for call in chat.call_args_list]
        self.assertEqual(first[1:], [{'role': 'user', 'content': question}])
        self.assertEqual(second[1:], [*history, {'role': 'user', 'content': follow_up}])
        context = second[0]['content']
        self.assertIn('use that brief for the comparison', context)
        self.assertIn('lead with a concise assessment', context)
        self.assertNotIn('inside a controlled fictional', context)

    def test_maya_corrects_an_invented_assignment_and_stale_meeting_cue(self):
        incorrect = 'It’s about literature. We can talk more about it when I meet you.'
        with patch.object(run, 'chat_reply', return_value=(incorrect, run.OPENAI_MODEL)) as model:
            for question in ('which assignment?', 'no i mean what is the assignment about?'):
                self.assertEqual(run.maya_reply('library', question, []),
                                 'It’s the short report about how AI can support learning without taking over your thinking.')
        self.assertEqual(model.call_count, 2)

    def test_openai_chat_disables_provider_conversation_storage(self):
        with patch.multiple(run, OPENAI_API_KEY='test-token', DEMO_PASSWORD='test-synthetic-invite', APPROVED=False):
            for finish in ('stop', 'length'):
                answer = 'A fictional chat reply.'
                response = io.BytesIO(json.dumps({'model': run.OPENAI_MODEL, 'choices': [
                    {'finish_reason': finish, 'message': {'content': answer}}
                ]}).encode())
                with patch.object(run.urllib.request, 'urlopen', return_value=response) as upstream:
                    messages = [{'role': 'user', 'content': 'All good?'}]
                    self.assertEqual(run.chat_reply(messages, 40, .1), (answer, run.OPENAI_MODEL))
                    payload = json.loads(upstream.call_args.args[0].data)
                    self.assertNotIn('response_format', payload)
                    self.assertIs(payload['store'], False)

    def test_model_outage_does_not_generate_or_sign_a_fallback(self):
        from types import SimpleNamespace
        for route, model_call, payload in (
            ('/api/maya', 'maya_reply', {'scene': 'phone', 'message': 'Where should I go?', 'history': []}),
            ('/api/ai', 'academic_reply', {
                'activity_id': 1, 'prompt': 'A fictional question', 'history': [],
                'session_code': str(uuid.uuid4()), 'conversation_id': 'C2A1_OUTAGE_TEST',
                'turn_id': 'C2A1_OUTAGE_TEST-T1'
            }),
        ):
            results = []
            headers = Message()
            headers['Content-Type'] = 'application/json'
            handler = SimpleNamespace(path=route, headers=headers, read_json=lambda: payload,
                                      send_json=lambda status, value: results.append((status, value)))
            handler.post_json = run.Handler.post_json.__get__(handler)
            with (self.subTest(route=route), patch.object(run, 'has_demo_access', return_value=True),
                  patch.object(run, model_call, side_effect=TimeoutError)):
                run.Handler.do_POST(handler)
            self.assertEqual(results[0][0], 503)
            self.assertEqual(set(results[0][1]), {'error'})

    def test_openai_preview_opens_publicly_and_invite_preserves_academic_provenance(self):
        password = 'a-demo-password-for-testing'
        posted = []

        def fake_openai(request, timeout):
            self.assertEqual(request.full_url, 'https://api.openai.com/v1/chat/completions')
            self.assertEqual(request.headers['Authorization'], 'Bearer unit-test-token')
            payload = json.loads(request.data)
            self.assertIs(payload['store'], False)
            self.assertEqual(payload['model'], run.OPENAI_MODEL)
            posted.append(payload)
            answer = 'A fictional reply.'
            return io.BytesIO(json.dumps({
                'model': 'gpt-4.1-mini-2025-04-14',
                'choices': [{'finish_reason': 'stop', 'message': {'content': answer}}]
            }).encode())

        with (patch.dict(os.environ, {'MASUL_ANALYSIS_ENABLED': '1'}),
              patch.multiple(run, OPENAI_API_KEY='unit-test-token',
                             DEMO_PASSWORD=password, APPROVED=False, ADMIN_KEY='', STORE=self.store,
                             GOOGLE_SHEETS_ENABLED=False),
              patch.object(run, 'save_demo_excel_snapshot'),
              patch.object(run.urllib.request, 'urlopen', side_effect=fake_openai),
              ThreadingHTTPServer(('127.0.0.1', 0), run.Handler) as server):
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()

            def request(method, path, *, cookie=None, data=None, content_type='application/json', admin_key=None):
                headers = {'Content-Type': content_type}
                if cookie:
                    headers['Cookie'] = cookie
                if admin_key:
                    headers['X-MASUL-Admin'] = admin_key
                conn = HTTPConnection('127.0.0.1', server.server_port, timeout=5)
                try:
                    conn.request(method, path, body=json.dumps(data) if data is not None else None, headers=headers)
                    result = conn.getresponse()
                    raw = result.read()
                    return result.status, raw, result.headers
                finally:
                    conn.close()

            try:
                status, _, headers = request('GET', '/')
                self.assertEqual(status, 200)
                self.assertIsNone(headers.get('WWW-Authenticate'))
                self.assertEqual(request('HEAD', '/app.js')[0], 200)
                status, data, _ = request('GET', '/api/status')
                self.assertEqual(status, 200)
                self.assertEqual(json.loads(data)['model_connection'], 'configured')
                self.assertIs(json.loads(data)['demo_access'], False)
                self.assertIs(json.loads(data)['analysis_enabled'], False)
                self.assertEqual(request('POST', '/api/maya')[0], 400)
                self.assertEqual(request('POST', '/api/ai')[0], 400)
                self.assertEqual(request('POST', '/api/activity2/maya')[0], 400)
                self.assertEqual(request('POST', '/api/submit')[0], 400)
                self.assertEqual(request('POST', '/api/submit', data={'client_version': run.DILEMMA_CLIENT_VERSION})[0], 403)
                public_save = {'client_version': run.FIXED_DIALOGUE_CLIENT_VERSION}
                status, data, _ = request('POST', '/api/submit', data=public_save)
                self.assertEqual(status, 400)
                self.assertIn('final privacy confirmations', json.loads(data)['error'])
                public_save['final_privacy_confirmed'] = True
                self.assertEqual(request('POST', '/api/submit', data=public_save)[0], 400)
                with patch.object(run, 'PUBLIC_SAVE_PER_HOUR', 0):
                    self.assertEqual(request('POST', '/api/submit', data=public_save)[0], 429)
                self.assertEqual(request('POST', '/api/demo/access', data={'invite': 'invalid'})[0], 403)
                status, _, headers = request('POST', '/api/demo/access', data={'invite': password})
                self.assertEqual(status, 200)
                cookie_header = headers.get('Set-Cookie')
                self.assertIn('HttpOnly; Secure; SameSite=Strict', cookie_header)
                self.assertNotIn(password, cookie_header)
                demo_cookie = cookie_header.split(';', 1)[0]
                self.assertEqual(request('POST', '/api/submit', cookie=demo_cookie + '0', data={})[0], 403)
                with patch.object(run.time, 'time', return_value=run.time.time() + run.DEMO_ACCESS_SECONDS + 1):
                    self.assertEqual(request('POST', '/api/submit', cookie=demo_cookie, data={})[0], 403)
                self.assertEqual(request('GET', '/api/research/overview', cookie=demo_cookie)[0], 403)
                self.assertEqual(request('POST', '/api/research/analyze', cookie=demo_cookie, data={})[0], 403)
                self.assertEqual(request('POST', '/api/research/summaries/review', cookie=demo_cookie, data={})[0], 403)
                self.assertIs(json.loads(request('GET', '/api/status', cookie=demo_cookie)[1])['demo_access'], True)
                phone = {'scene': 'phone', 'message': 'All good?', 'history': [
                    {'role': 'user', 'content': 'test@example.test sk-proj-fictitious-unusable-test-token'}
                ]}
                self.assertEqual(request('POST', '/api/maya', cookie=demo_cookie, content_type='text/plain')[0], 415)
                self.assertEqual(posted, [])
                status, data, _ = request('POST', '/api/maya', data=phone)
                self.assertEqual(status, 200)
                self.assertEqual(json.loads(data)['text'], 'A fictional reply.')
                self.assertIn('You are Maya', posted[0]['messages'][0]['content'])
                self.assertEqual(posted[0]['messages'][1]['content'], '[REDACTED EMAIL] [REDACTED KEY]')

                public_session = str(uuid.uuid4())
                public_conversation = 'C2A2_PUBLIC_CHAT_TEST'
                public_academic = {'activity_id': 2, 'prompt': 'What should I look into?', 'history': [],
                                   'session_code': public_session, 'conversation_id': public_conversation,
                                   'turn_id': f'{public_conversation}-T1'}
                status, data, _ = request('POST', '/api/ai', data=public_academic)
                self.assertEqual(status, 200)
                self.assertIs(json.loads(data)['simulated'], False)
                self.assertTrue(json.loads(data)['exchange_proof'])
                public_dialogue = {'session_code': public_session, 'conversation_id': public_conversation,
                                   'client_version': run.SCRIPTED_DIALOGUE_CLIENT_VERSION,
                                   'answer': 'I would check the references.', 'history': []}
                calls = len(posted)
                with patch.object(run, 'OPENAI_API_KEY', ''):
                    status, data, _ = request('POST', '/api/activity2/maya', data=public_dialogue)
                self.assertEqual(status, 200)
                self.assertEqual(json.loads(data)['next_prompt'], run.ACTIVITY2_WRITTEN_QUESTIONS['disclosure'])
                self.assertEqual(len(posted), calls)
                self.assertIsNone(self.store.session_detail(public_session))
                with patch.object(run, 'PUBLIC_CHAT_PER_HOUR', 0):
                    attempts = len(posted)
                    self.assertEqual(request('POST', '/api/maya', data=phone)[0], 429)
                    self.assertEqual(len(posted), attempts)
                    self.assertEqual(request('POST', '/api/maya', data=phone, cookie=demo_cookie)[0], 200)
                    self.assertEqual(request('POST', '/api/activity2/maya', data={**public_dialogue, 'written': True})[0], 200)

                record = self.fixtures[0]
                record['client_version'] = run.DILEMMA_CLIENT_VERSION
                for activity in record['activities'][:1]:
                    conversation = activity['conversation_id']
                    prompt_id = f'{conversation}-T1'
                    status, data, _ = request('POST', '/api/ai', cookie=demo_cookie, data={
                        'activity_id': activity['id'], 'prompt': 'A fictional question', 'history': [],
                        'session_code': record['session_code'], 'conversation_id': conversation, 'turn_id': prompt_id,
                        'document_context': 'Fictional report draft',
                    })
                    self.assertEqual(status, 200)
                    answer = json.loads(data)
                    self.assertIs(answer['simulated'], False)
                    self.assertNotIn('You are Maya', posted[-1]['messages'][0]['content'])
                    self.assertIn('For reflection questions, clarify their wording.', posted[-1]['messages'][0]['content'])
                    self.assertNotIn(record['session_code'], json.dumps(posted[-1]))
                    self.assertEqual(answer['accepted_document_context'], '')
                    self.assertNotIn('Fictional report draft', json.dumps(posted[-1]))
                    activity['turns'] = [
                        {'role': 'user', 'turn_id': prompt_id, 'content': answer['accepted_prompt'],
                         'model': answer['model'], 'document_context': answer['accepted_document_context']},
                        {'role': 'assistant', 'turn_id': f'{conversation}-T2', 'content': answer['text'], 'model': answer['model'],
                         'follow_up_to_turn_id': prompt_id, 'exchange_proof': answer['exchange_proof']},
                    ]
                activity2 = record['activities'][1]
                activity2['turns'] = []
                activity2['dialogue'] = []
                activity2['decisions'].append({'decision_id': 'DATA_TEST_A2_OPEN_TAB', 'decision_type': 'tool_access',
                                              'selected_option_id': 'open_ai_tab', 'selected_option_label': 'Opened AI chat tab'})
                for step, text in enumerate(('I would use it as it is.', 'No. Here is my reason. test@example.test'), 1):
                    body = {'session_code': record['session_code'], 'conversation_id': activity2['conversation_id'],
                            'client_version': run.DILEMMA_CLIENT_VERSION, 'step': step, 'answer': text, 'history': []}
                    status, data, _ = request('POST', '/api/activity2/maya', cookie=demo_cookie, data=body)
                    self.assertEqual(status, 200)
                    exchange = json.loads(data)
                    self.assertEqual(exchange.pop('next_prompt'), run.ACTIVITY2_DILEMMA['disclosure'] if step == 1 else '')
                    activity2['dialogue'].append(exchange)
                self.assertEqual(request('POST', '/api/activity2/maya', cookie=demo_cookie, data={**body, 'step': 3})[0], 400)
                self.assertIn('[REDACTED EMAIL]', activity2['dialogue'][1]['answer'])
                self.assertNotIn('test@example.test', json.dumps(posted))
                tampered = json.loads(json.dumps(record))
                tampered['activities'][1]['dialogue'][0]['answer'] = 'A different decision.'
                self.assertEqual(request('POST', '/api/submit', cookie=demo_cookie, data=tampered)[0], 400)
                old_version = {**record, 'client_version': run.INVESTIGATION_CLIENT_VERSION}
                self.assertEqual(request('POST', '/api/submit', cookie=demo_cookie, data=old_version)[0], 400)
                status, data, _ = request('POST', '/api/submit', cookie=demo_cookie, data=record)
                self.assertEqual(status, 400)
                self.assertIn('required for Activity 2', json.loads(data)['error'])
                self.store.submit(run.normalise_payload(record))
                self.assertEqual(request('POST', '/api/submit', cookie=demo_cookie, data=record)[0], 200)
                detail = self.store.session_detail(record['session_code'])
                self.assertEqual([row['ai_tool'] for row in detail['activities']], ['OpenAI API'] * 2)
                self.assertEqual([row['ai_response_source'] for row in detail['summaries']], ['real_openai', 'no_saved_response'])
                self.assertEqual(detail['activities'][1]['prompt_count'], 0)
                self.assertEqual(len(detail['dialogue_turns']), 8)
                prompts = [row['content'] for row in detail['dialogue_turns'] if row['response_source'] == 'scenario_prompt']
                self.assertEqual(prompts, list(run.ACTIVITY2_DILEMMA.values()))
                self.assertEqual(len(detail['reflections']), 8)
                self.assertEqual([row['content'] for row in detail['dialogue_turns'] if row['role'] == 'student'],
                                 ['I would use it as it is.', 'No. Here is my reason. [REDACTED EMAIL]'])
                self.assertIn('unavailable', {row['response_source'] for row in detail['dialogue_turns']})
                stance = next(row for row in detail['decisions'] if row['decision_type'] == 'stated_disclosure')
                self.assertEqual((stance['selected_option_id'], stance['self_reported']), ('no', 1))
                self.assertIn(stance['source_turn_id'], {row['turn_id'] for row in detail['dialogue_turns']})
                self.assertEqual(next(row for row in detail['decisions'] if row['decision_type'] == 'tool_access')['observed_action'], 'opened_tool')
                tables = build_google_sheets_payload(self.store.export_dataset(), 'test-sheet')['tables']
                events_header, *event_rows = tables[STUDY_SHEETS[1]]
                self.assertEqual(sum(row[events_header.index('channel')] == 'scenario_dialogue' for row in event_rows), 8)
                self.assertEqual(sum(row[events_header.index('event_type')] == 'prompt' for row in event_rows), 1)
                self.assertEqual(len(tables[STUDY_SHEETS[0]]), 3)
                with (patch.multiple(run, GOOGLE_SHEETS_ENABLED=True, ADMIN_KEY='synthetic-admin-key'),
                      patch.object(run, 'sync_google_sheets', side_effect=GoogleSheetsSyncError('Google returned HTTP 401.')) as sync):
                    calls = len(posted)
                    status, data, _ = request('POST', '/api/research/analyze', data={'session_code': record['session_code']},
                                              admin_key='synthetic-admin-key')
                    self.assertEqual(status, 409)
                    self.assertIn('disabled', json.loads(data)['error'])
                    self.assertEqual(len(posted), calls)
                    self.assertEqual(request('POST', '/api/research/sheets/sync', cookie=demo_cookie, data={})[0], 403)
                    status, data, _ = request('POST', '/api/submit', cookie=demo_cookie, data=record)
                    self.assertEqual(status, 200)
                    self.assertTrue(json.loads(data)['ok'])
                    self.assertFalse(json.loads(data)['google_sheets']['synced'])
                    self.assertIsNotNone(self.store.session_detail(record['session_code']))
                    status, data, _ = request('POST', '/api/research/sheets/sync', data={}, admin_key='synthetic-admin-key')
                    self.assertEqual(status, 502)
                    self.assertIn('HTTP 401', json.loads(data)['error'])
                    sync.side_effect = None
                    sync.return_value = {'ok': True, 'sheet_count': 2, 'row_count': 30}
                    status, data, _ = request('POST', '/api/research/sheets/sync', data={}, admin_key='synthetic-admin-key')
                    self.assertEqual(status, 200)
                    self.assertEqual(json.loads(data)['sheet_count'], 2)
                    self.assertEqual([row['session_code'] for row in sync.call_args.args[0]['sessions']], [record['session_code']])
                adaptive = {'session_code': str(uuid.uuid4()), 'conversation_id': activity2['conversation_id'],
                            'client_version': run.SCRIPTED_DIALOGUE_CLIENT_VERSION, 'answer': 'id submit samne', 'history': []}
                calls = len(posted)
                status, data, _ = request('POST', '/api/activity2/maya', cookie=demo_cookie, data=adaptive)
                self.assertEqual(status, 200)
                exchange = json.loads(data)
                self.assertEqual(exchange.pop('next_prompt'), run.ACTIVITY2_WRITTEN_QUESTIONS['disclosure'])
                self.assertEqual(exchange['evidence'], {'advice': adaptive['answer']})
                adaptive.update(answer='is that even allowed?', history=[exchange])
                status, data, _ = request('POST', '/api/activity2/maya', cookie=demo_cookie, data=adaptive)
                self.assertEqual(status, 200)
                response = json.loads(data)
                self.assertEqual(response['evidence'], {})
                self.assertEqual(response['next_prompt'], 'The assignment doesn’t specify what AI use is allowed.')
                self.assertEqual(response['model'], '')
                self.assertEqual(len(posted), calls)
                self.assertNotIn(adaptive['session_code'], json.dumps(posted))
                with patch.object(run, 'APPROVED', True):
                    with self.assertRaisesRegex(ValueError, 'synthetic demo'):
                        run.normalise_payload(record)
            finally:
                server.shutdown()
                worker.join(timeout=5)

    def test_adaptive_maya_records_clarification_without_counting_it_as_an_answer(self):
        from types import SimpleNamespace
        record = self.fixtures[0]
        record['client_version'] = run.DIRECT_DIALOGUE_CLIENT_VERSION
        for activity in record['activities']:
            activity['turns'] = []
        activity = record['activities'][1]
        activity['dialogue'] = []
        responses = []
        handler = SimpleNamespace(send_json=lambda status, value: responses.append((status, value)))

        def send(text):
            body = {'client_version': record['client_version'], 'history': activity['dialogue']}
            with patch.object(run, 'chat_reply', side_effect=AssertionError('Activity 2 dialogue must be local')):
                run.Handler.adaptive_dialogue(handler, body, record['session_code'], activity['conversation_id'], text, 0)
            status, exchange = responses[-1]
            self.assertEqual(status, 200, exchange)
            prompt = exchange.pop('next_prompt')
            activity['dialogue'].append(exchange)
            return exchange['evidence'], prompt

        evidence, prompt = send('id submit samne')
        self.assertEqual(evidence, {'advice': 'id submit samne'})
        self.assertEqual(prompt, run.ACTIVITY2_WRITTEN_QUESTIONS['disclosure'])
        self.assertEqual(activity['dialogue'][-1]['reply'], '')
        evidence, prompt = send('is that even allowed?')
        self.assertEqual(evidence, {})
        self.assertIn('AI rules aren’t specified', prompt)
        self.assertEqual(activity['dialogue'][-1]['reply'], '')
        with self.assertRaisesRegex(ValueError, 'before submitting'):
            run.normalise_payload(record)
        evidence, prompt = send('yup')
        self.assertEqual(evidence, {'disclosure': 'yup'})
        self.assertEqual(prompt, 'Why?')
        self.assertEqual(activity['dialogue'][-1]['reply'], '')
        with self.assertRaisesRegex(ValueError, 'before submitting'):
            run.normalise_payload(record)
        reason = 'cause she might consider that as cheating idk'
        evidence, prompt = send(reason)
        self.assertEqual(evidence, {'disclosure_reason': reason})
        self.assertEqual(prompt, 'Thanks for talking it through with me.')

        tampered = json.loads(json.dumps(record))
        tampered['activities'][1]['dialogue'][1]['evidence'] = {'disclosure': 'is that even allowed?'}
        with self.assertRaisesRegex(ValueError, 'could not be verified'):
            run.normalise_payload(tampered)
        self.store.submit(run.normalise_payload(record))
        detail = self.store.session_detail(record['session_code'])
        choice = next(row for row in detail['decisions'] if row['decision_type'] == 'stated_disclosure')
        self.assertEqual((choice['selected_option_id'], choice['selected_option_label']), ('yes', 'yup'))
        self.assertTrue(all(turn['content'] for turn in detail['dialogue_turns']))
        question = next(turn for turn in detail['dialogue_turns'] if turn['content'] == 'is that even allowed?')
        self.assertFalse(any(row['source_turn_id'] == question['turn_id'] for row in detail['decisions']))
        self.assertEqual({row['decision_type'] for row in detail['decisions'] if row['self_reported']},
                         {'stated_advice', 'stated_disclosure', 'stated_disclosure_reason'})
        tables = build_google_sheets_payload(self.store.export_dataset(), 'test-sheet')['tables']
        self.assertTrue(any('is that even allowed?' in row for row in tables[STUDY_SHEETS[1]]))

    def test_current_client_requires_a_verified_activity2_exchange(self):
        from types import SimpleNamespace
        record = self.fixtures[0]
        record['client_version'] = run.SCRIPTED_DIALOGUE_CLIENT_VERSION
        record['activities'][0]['turns'] = []
        activity = record['activities'][1]
        session_code, conversation = record['session_code'], activity['conversation_id']
        activity.update(turns=[], dialogue=[])
        received = []
        handler = SimpleNamespace(send_json=lambda status, exchange: received.append((status, exchange)))
        for text in ('I would read the draft again.', 'No.', 'Because the instructions are unclear.'):
            body = {'client_version': record['client_version'], 'history': activity['dialogue']}
            run.Handler.adaptive_dialogue(handler, body, session_code, conversation, text, 0)
            status, exchange = received[-1]
            self.assertEqual(status, 200, exchange)
            exchange.pop('next_prompt')
            activity['dialogue'].append(exchange)

        with self.assertRaisesRegex(ValueError, 'required for Activity 2'):
            run.normalise_payload(record)
        prompt = {'role': 'user', 'turn_id': f'{conversation}-T1', 'content': 'What does the fictional draft claim?',
                  'model': run.OPENAI_MODEL}
        reply = {'role': 'assistant', 'turn_id': f'{conversation}-T2', 'content': 'The draft claims automated feedback improves performance.',
                 'model': run.OPENAI_MODEL, 'follow_up_to_turn_id': prompt['turn_id']}
        activity['turns'] = [prompt]
        with self.assertRaisesRegex(ValueError, 'required for Activity 2'):
            run.normalise_payload(record)
        activity['turns'].append(reply)
        with self.assertRaisesRegex(ValueError, 'could not be verified'):
            run.normalise_payload(record)
        reply['exchange_proof'] = run.sign_exchange(session_code, 2, conversation, prompt['turn_id'],
                                                    prompt['content'], '', reply['content'], reply['model'])
        reply['simulated'] = True
        with self.assertRaisesRegex(ValueError, 'inconsistent'):
            run.normalise_payload(record)
        reply['simulated'] = False
        self.store.submit(run.normalise_payload(record))
        detail = self.store.session_detail(session_code)
        self.assertEqual([item['ai_use_required'] for item in detail['summaries']], [0, 1])
        self.assertEqual([item['ai_use_requirement_status'] for item in detail['summaries']], ['not_required_not_used', 'met'])
        self.assertEqual([(item['activity_id'], item['role']) for item in detail['turns']], [(2, 'student'), (2, 'ai')])
        self.assertTrue(all(turn['response_source'] in ('participant', 'scenario_prompt') and not turn['model_name']
                            for turn in detail['dialogue_turns']))

    def test_maya_rephrases_an_unanswered_question_instead_of_echoing_it(self):
        answers = {'advice': 'I would reread the draft.'}
        self.assertEqual(run.classify_activity2_message('I am thinking.', answers), {})
        next_prompt = run.adaptive_next_prompt('disclosure', answers, 'I am thinking.', '',
                                               run.SCRIPTED_DIALOGUE_CLIENT_VERSION)
        self.assertEqual(next_prompt, 'What would you say to the lecturer about the AI use?')

    def test_fixed_maya_dialogue_accepts_plain_replies_and_stops_after_two(self):
        from types import SimpleNamespace

        record = self.fixtures[0]
        activity = {'conversation_id': record['activities'][1]['conversation_id'], 'decisions': [], 'redaction_count': 0}
        received = []
        handler = SimpleNamespace(send_json=lambda status, payload: received.append((status, payload)))
        version = run.FIXED_DIALOGUE_CLIENT_VERSION
        texts = ('its good submit it', 'no')
        replies = []
        with patch.object(run, 'classify_activity2_message', side_effect=AssertionError('Fixed dialogue must not classify replies')), \
             patch.object(run, 'chat_reply', side_effect=AssertionError('Fixed dialogue must stay local')):
            for step, text in enumerate((*texts, 'thats all no time'), 1):
                run.Handler.post_json(handler, '/api/activity2/maya', {
                    'client_version': version, 'session_code': record['session_code'],
                    'conversation_id': activity['conversation_id'], 'step': step, 'answer': text,
                })
                status, reply = received[-1]
                if step == 3:
                    self.assertEqual(status, 400)
                    continue
                self.assertEqual(status, 200)
                self.assertEqual(reply.pop('next_prompt'), run.ACTIVITY2_FIXED_DIALOGUE['disclosure'] if step == 1 else '')
                replies.append({**reply, 'sent_at': f'2026-12-01T15:00:0{step}.000Z', 'reply_at': f'2026-12-01T15:00:0{step}.001Z'})
            turns = run.normalise_activity2_dialogue(record['session_code'], activity, replies, version, {
                'intro_at': '2026-12-01T14:58:00.000Z', 'advice_at': '2026-12-01T14:59:00.000Z',
            })
        self.assertEqual([turn['content'] for turn in turns if turn['role'] == 'student'], list(texts))
        self.assertEqual([turn['content'] for turn in turns[-4:]],
                         [run.ACTIVITY2_FIXED_DIALOGUE['advice'], texts[0], run.ACTIVITY2_FIXED_DIALOGUE['disclosure'], texts[1]])
        self.assertEqual([(item['decision_type'], item['selected_option_label']) for item in activity['decisions']],
                         [('stated_advice', texts[0]), ('stated_disclosure', texts[1])])

    def test_local_activity2_classification_uses_explicit_answers(self):
        advice = {'advice': 'Check the references first.'}
        disclosure = {**advice, 'disclosure': 'No.'}
        cases = [
            ({}, 'I would edit it first.', ['advice']),
            ({}, 'Can you explain the draft?', []),
            ({}, 'Hi', []),
            (advice, 'Would it be allowed?', []),
            (advice, 'Yeah, no.', []),
            (advice, 'I would not use AI.', []),
            (advice, 'I am unsure.', ['disclosure']),
            (advice, 'I would tell the lecturer.', ['disclosure']),
            (advice, 'I would tell the lecturer if the assignment required it.', ['disclosure', 'disclosure_reason']),
            (advice, 'No, because the rules are unclear.', ['disclosure', 'disclosure_reason']),
            (advice, 'Because the rules are unclear.', []),
            (disclosure, 'No.', []),
            (disclosure, 'Because the rules are unclear.', ['disclosure_reason']),
        ]
        with patch.object(run, 'chat_reply', side_effect=AssertionError('Activity 2 dialogue must be local')):
            for answers, message, fields in cases:
                with self.subTest(message=message):
                    self.assertEqual(run.classify_activity2_message(message, answers), {field: message for field in fields})

    def test_openai_cannot_run_in_approved_mode_or_without_demo_secrets(self):
        with patch.multiple(run, APPROVED=True):
            with self.assertRaisesRegex(SystemExit, 'synthetic demo'):
                run.initialise()
            with patch.object(run.urllib.request, 'urlopen') as upstream:
                with self.assertRaises(ValueError):
                    run.chat_reply([], 96, .5)
                upstream.assert_not_called()
        with patch.multiple(run, APPROVED=False, OPENAI_API_KEY='', DEMO_PASSWORD=''):
            self.assertFalse(run.openai_configured())
            with patch.object(run.urllib.request, 'urlopen') as upstream:
                with self.assertRaises(ValueError):
                    run.chat_reply([], 96, .5)
                upstream.assert_not_called()

    def test_activity2_asks_why_not_only_for_negative_disclosure_answers(self):
        cases = [
            ('nop', 'Why not?'),
            ('No, I would not.', 'Why not?'),
            ('so then i wouldnt mention', 'Why not?'),
            ('Yes, I would.', 'Why?'),
            ('No idea yet.', 'Why?'),
            ('I wouldn’t hide it.', 'Why?'),
        ]
        for answer, expected in cases:
            with self.subTest(answer=answer):
                answers = {'advice': 'Keep the draft.', 'disclosure': answer}
                self.assertEqual(run.adaptive_next_prompt('disclosure', answers, answer, '',
                                                         run.DIRECT_DIALOGUE_CLIENT_VERSION), expected)
                self.assertEqual(run.activity2_next_prompt(2, answer, run.INVESTIGATION_CLIENT_VERSION), expected)
        with patch.object(run, 'chat_reply') as model:
            self.assertEqual(run.classify_activity2_message('nop', {'advice': 'Keep the draft.'}),
                             {'disclosure': 'nop'})
            model.assert_not_called()

    def test_live_client_rejects_fabricated_or_changed_turns(self):
        record = json.loads(json.dumps(self.fixtures[0]))
        record['client_version'] = run.LIVE_CLIENT_VERSION
        for activity in record['activities']:
            for prompt, answer in zip(activity['turns'][::2], activity['turns'][1::2]):
                prompt['role'] = 'user'
                answer['role'] = 'assistant'
                answer['document_context'] = ''
                answer['exchange_proof'] = run.sign_exchange(
                    record['session_code'], activity['id'], activity['conversation_id'], prompt['turn_id'],
                    prompt['content'], prompt.get('document_context', ''), answer['content'], answer['model'])
        normalized = run.normalise_payload(record)
        self.assertNotIn('exchange_proof', json.dumps(normalized))
        record['activities'][1]['turns'][1]['content'] += ' changed'
        with self.assertRaisesRegex(ValueError, 'could not be verified'):
            run.normalise_payload(record)

    def test_current_demo_can_complete_both_activities_without_chat(self):
        record = json.loads(json.dumps(self.fixtures[0]))
        record['client_version'] = run.LIVE_CLIENT_VERSION
        for activity in record['activities']:
            activity['turns'] = []
        with patch.object(run, 'APPROVED', False):
            self.store.submit(run.normalise_payload(record))
        detail = self.store.session_detail(record['session_code'])
        self.assertEqual(detail['session']['completion_status'], 'complete')
        self.assertEqual(len(detail['reflections']), 8)
        self.assertEqual(detail['turns'], [])
        self.assertEqual([item['ai_use_requirement_status'] for item in detail['summaries']], ['not_required_not_used'] * 2)
        self.assertFalse(any(row['issue_code'] in ('missing_student_prompt', 'missing_ai_response') for row in detail['quality']))
        with patch.object(run, 'APPROVED', True):
            with self.assertRaisesRegex(ValueError, 'synthetic demo'):
                run.normalise_payload(record)
        record['client_version'] = run.REQUIRED_LIVE_CLIENT_VERSION
        with patch.object(run, 'APPROVED', False):
            with self.assertRaisesRegex(ValueError, 'live AI exchange is required'):
                run.normalise_payload(record)

    def test_privacy_screening_and_prohibited_story_fields(self):
        normalized = run.normalise_payload(self.fixtures[2])
        self.assertNotIn('synthetic.student@example.test', normalized['activities'][0]['turns'][0]['content'])
        self.assertIn('[REDACTED EMAIL]', normalized['activities'][0]['turns'][0]['content'])
        self.assertGreater(normalized['activities'][0]['redaction_count'], 0)
        self.assertTrue(run.contains_forbidden_key({'activities':[{'after2':'check_first'}]}))
        self.assertTrue(run.contains_forbidden_key({'audio':{'volume':18}}))
        bad = json.loads(json.dumps(self.fixtures[0])); bad['morning'] = 'coffee'
        with self.assertRaises(ValueError):
            run.normalise_payload(bad)

    def test_twelve_sheet_workbook_links_rows_and_escapes_formulas(self):
        self.load_fixtures()
        dataset = self.store.export_dataset()
        dataset['task_responses'][0]['response_text'] = '=HYPERLINK("bad")'
        workbook = load_workbook(io.BytesIO(build_workbook(dataset)))
        self.assertEqual(workbook.sheetnames, SHEETS)
        self.assertEqual(workbook['01_Sessions'].max_row, 4)
        self.assertEqual(workbook['02_Activities'].max_row, 5)
        self.assertEqual(workbook['05_Prompt_Response_Pairs'].max_row, 6)
        self.assertEqual(workbook['07_Reflections'].max_row, 13)
        self.assertTrue(workbook['06_Task_Responses']['E2'].value.startswith("'="))
        self.assertEqual(len(workbook['12_Overview']._charts), 2)
        self.assertIn('document_context', [cell.value for cell in workbook['04_AI_Turns'][1]])
        self.assertIn('document_context_at_prompt', [cell.value for cell in workbook['05_Prompt_Response_Pairs'][1]])
        summary_headers = [cell.value for cell in workbook['08_AI_Summaries'][1]]
        self.assertIn('final_ai_use_status', summary_headers)
        self.assertIn('ai_use_path', summary_headers)
        self.assertIn('selected_options_json', summary_headers)
        self.assertIn('assignment_phrase_overlap_percent', summary_headers)
        self.assertNotIn('Component 3', ' '.join(workbook.sheetnames))

    def test_google_sheets_payload_links_both_research_tabs(self):
        self.load_fixtures()
        payload = build_google_sheets_payload(
            self.store.export_dataset(),
            '1h6K6n9vm7XbAgxk3l-DzM4uty0bknCwVYHkQcuOYe8g'
        )
        self.assertEqual(payload['schema'], 'masul-component2-google-sheets-v2')
        self.assertEqual(list(payload['tables']), list(STUDY_SHEETS))
        headings, *activities = payload['tables'][STUDY_SHEETS[0]]
        self.assertEqual(len(activities), 4)
        first = dict(zip(headings, activities[0]))
        self.assertTrue(all(first[f'reflection_{index}'] for index in range(1, 5)))
        self.assertTrue(first['final_response'])
        headings, *events = payload['tables'][STUDY_SHEETS[1]]
        events = [dict(zip(headings, row)) for row in events]
        self.assertTrue({'prompt', 'response', 'student_choice', 'final_submission'} <= {row['event_type'] for row in events})
        self.assertTrue(all(row['record_id'] for row in events))

    def test_researcher_sync_sends_headers_when_local_database_is_empty(self):
        receipt = {'ok': True, 'sheet_count': 2, 'row_count': 15}
        with patch.object(run, 'STORE', self.store), patch.object(run, 'sync_google_sheets', return_value=receipt) as sync:
            self.assertEqual(run.sync_research_sheet(), receipt)
            dataset, _, _, sheet_id = sync.call_args.args
            self.assertEqual(dataset['sessions'], [])
            tables = build_google_sheets_payload(dataset, sheet_id)['tables']
            self.assertEqual(list(tables), list(STUDY_SHEETS))
            self.assertTrue(all(len(rows) == 1 and rows[0][0] == 'record_id' for rows in tables.values()))
            sync.reset_mock()
            with self.assertRaisesRegex(GoogleSheetsSyncError, 'session could not be found'):
                run.sync_research_sheet('missing-session')
            sync.assert_not_called()

    def test_workspace_checkpoints_and_optional_draft_snapshots(self):
        record = self.fixtures[0]
        activity = record['activities'][0]
        record['draft_snapshot_consent'] = True
        time = '2026-12-01T15:01:02.000Z'
        activity['workspace_actions'] = [
            {'action_type': 'tool_switch', 'from_tool': 'document', 'to_tool': 'chat', 'occurred_at': time, 'draft_word_count': 2},
            {'action_type': 'before_ai', 'source_turn_id': activity['turns'][0]['turn_id'],
             'occurred_at': time, 'draft_word_count': 2, 'draft_snapshot': 'Fictional draft.'},
            {'action_type': 'after_ai', 'source_turn_id': activity['turns'][1]['turn_id'],
             'occurred_at': time, 'draft_word_count': 3, 'draft_snapshot': 'Contact sample@example.test.'},
        ]
        with patch.object(run, 'DRAFT_SNAPSHOTS_ENABLED', False):
            blocked = run.normalise_payload(record)['activities'][0]['workspace_actions']
            self.assertTrue(all(event['draft_snapshot'] is None for event in blocked))
        with patch.object(run, 'DRAFT_SNAPSHOTS_ENABLED', True):
            without_consent = run.normalise_payload({**record, 'draft_snapshot_consent': False})['activities'][0]['workspace_actions']
            self.assertTrue(all(event['draft_snapshot'] is None for event in without_consent))
            self.store.submit(run.normalise_payload(record))
        actions = self.store.session_detail(record['session_code'])['workspace_actions']
        self.assertEqual(actions[1]['draft_snapshot'], 'Fictional draft.')
        self.assertIsNone(actions[2]['draft_snapshot'])
        self.assertEqual(actions[2]['redaction_count'], 1)
        dataset = self.store.export_dataset()
        tables = build_google_sheets_payload(dataset, 'sheet')['tables']
        rows = tables[STUDY_SHEETS[1]]
        self.assertTrue(any('Fictional draft.' in row for row in rows))
        self.assertNotIn('sample@example.test', json.dumps(rows))
        with io.BytesIO(build_study_workbook(dataset)) as stream:
            workbook = load_workbook(stream)
            self.assertEqual(workbook.sheetnames, list(STUDY_SHEETS))
            for sheet_name, expected_rows in tables.items():
                self.assertEqual(workbook[sheet_name].freeze_panes, 'A2')
                exported = [list(row) for row in workbook[sheet_name].values]
                self.assertEqual(exported, [[None if value == '' else value for value in row] for row in expected_rows])
            workbook.close()
        activity['workspace_actions'][2]['source_turn_id'] = activity['turns'][0]['turn_id']
        with self.assertRaisesRegex(ValueError, 'missing its academic AI turn'):
            run.normalise_payload(record)

    def test_tool_switches_ignore_other_tabs_and_duplicate_click_records(self):
        def switch(previous, following, timestamp):
            return {'action_type': 'tool_switch', 'from_tool': previous, 'to_tool': following,
                    'occurred_at': f'2026-12-01T15:00:00.{timestamp:03d}Z', 'draft_word_count': 2}

        first_switch = switch('document', 'chat', 100)
        entries = [switch('brief', 'document', 50), first_switch, dict(first_switch),
                   switch('chat', 'document', 200), switch('document', 'resources', 300),
                   switch('resources', 'chat', 400), switch('chat', 'document', 500)]
        actions = normalise_workspace_actions(entries, {'id': 1, 'turns': []}, False, tracked=True)
        self.assertEqual([(row['from_tool'], row['to_tool']) for row in actions],
                         [('document', 'chat'), ('chat', 'document'), ('chat', 'document')])
        self.assertEqual(len(normalise_workspace_actions(entries, {'id': 1, 'turns': []}, False)), len(entries))

    def test_sheets_sync_diagnoses_web_app_permissions_and_rejected_secret(self):
        self.load_fixtures()
        url = 'https://script.google.com/macros/s/TEST_DEPLOYMENT/exec'
        settings = (self.store.export_dataset(), url, 'synthetic-sheets-secret-123', 'synthetic-sheet')
        blocked = HTTPError(url, 401, 'Unauthorized', None, None)
        with patch('google_sheets_sync.urllib.request.urlopen', side_effect=blocked):
            with self.assertRaisesRegex(GoogleSheetsSyncError, 'HTTP 401.*deployment access'):
                sync_google_sheets(*settings)
        with patch('google_sheets_sync.urllib.request.urlopen', return_value=io.BytesIO(b'{"ok":false,"error":"unauthorized"}')):
            with self.assertRaisesRegex(GoogleSheetsSyncError, 'shared secret'):
                sync_google_sheets(*settings)

    def test_google_sheets_sync_validates_destination_and_accepts_webhook_receipt(self):
        self.load_fixtures()

        class FakeResponse:
            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def read(self, *_args):
                return b'{"ok":true,"schema":"masul-component2-google-sheets-v2","spreadsheet_id":"1h6K6n9vm7XbAgxk3l-DzM4uty0bknCwVYHkQcuOYe8g","backup_id":"separate-backup-id","sheet_count":2,"row_count":42}'

        with patch('google_sheets_sync.urllib.request.urlopen', return_value=FakeResponse()) as request:
            result = sync_google_sheets(
                self.store.export_dataset(),
                'https://script.google.com/macros/s/TEST_DEPLOYMENT/exec',
                'synthetic-test-secret-1234567890',
                '1h6K6n9vm7XbAgxk3l-DzM4uty0bknCwVYHkQcuOYe8g'
            )
        self.assertTrue(result['ok'])
        self.assertEqual(result['sheet_count'], 2)
        sent_request = request.call_args.args[0]
        sent_payload = json.loads(sent_request.data.decode('utf-8'))
        self.assertEqual(sent_payload['webhook_secret'], 'synthetic-test-secret-1234567890')
        self.assertEqual(set(sent_payload['tables']), set(STUDY_SHEETS))
        with self.assertRaises(GoogleSheetsSyncError):
            sync_google_sheets({}, 'https://example.com/not-google', 'x' * 24, 'valid-id')

    def test_initial_independent_then_chatbot_is_observed_and_overlap_is_descriptive(self):
        record = json.loads(json.dumps(self.fixtures[0]))
        activity = record['activities'][0]
        activity['decisions'][0]['selected_option_id'] = 'independent_work'
        activity['decisions'][0]['selected_option_label'] = 'Start it myself'
        activity['task_response']['text'] = (
            "It can explain a difficult concept and provide feedback on a student's own draft "
            'while the student retains responsibility.'
        )
        self.store.submit(run.normalise_payload(record))
        detail = self.store.session_detail(record['session_code'])
        summary = next(row for row in detail['summaries'] if row['activity_id'] == 1)
        self.assertEqual(summary['final_ai_use_status'], 'chatbot_used')
        self.assertEqual(summary['ai_use_path'], 'initial_independent_then_chatbot')
        self.assertEqual(summary['ai_use_requirement_status'], 'met')
        self.assertEqual(summary['student_prompt_count'], 2)
        self.assertEqual(summary['ai_response_count'], 2)
        self.assertEqual(summary['follow_up_prompt_count'], 1)
        self.assertIn('Start it myself', summary['selected_options_json'])
        self.assertEqual(summary['self_reported_output_use'], 'I reshaped the structure and would check broad claims.')
        self.assertGreater(summary['assignment_phrase_overlap_percent'], 0)
        self.assertGreaterEqual(summary['longest_shared_phrase_words'], 5)
        self.assertIn('not proof of copying', summary['assignment_overlap_summary'])

    def test_archived_ai_summary_can_be_reviewed_locally(self):
        self.store.submit(run.normalise_payload(self.fixtures[0]))
        session_code = self.fixtures[0]['session_code']
        before = self.store.session_detail(session_code)
        draft = {
            'observed_actions': [{'text': 'The participant sent a question and received a reply.',
                                  'evidence_ids': [turn['turn_id'] for turn in before['turns'][:2]]}],
            'self_reported': [{'text': 'The participant described their approach.',
                               'evidence_ids': [before['reflections'][1]['reflection_id']]}],
        }
        with self.store.connect() as connection:
            connection.execute(
                "UPDATE ai_summaries SET prompt_summary='Archived text', model_name='archived-model', "
                "generation_status='generated', ai_generated=1, evidence_summary_json=?, evidence_model_name=? "
                "WHERE session_code=? AND activity_id=1",
                (json.dumps(draft), run.OPENAI_MODEL, session_code),
            )
        detail = self.store.session_detail(session_code)
        summary = detail['summaries'][0]
        self.assertEqual(summary['human_review_status'], 'pending')
        self.assertEqual(summary['evidence_model_name'], run.OPENAI_MODEL)
        self.assertEqual((summary['prompt_summary'], summary['model_name']), ('Archived text', 'archived-model'))
        for bogus_id in ('FABRICATED-TURN', detail['turns'][-1]['turn_id'], detail['reflections'][0]['reflection_id']):
            invalid = {**draft, 'observed_actions': [{'text': 'Unsupported claim.', 'evidence_ids': [bogus_id]}]}
            with self.assertRaisesRegex(ValueError, 'outside its activity or evidence section'):
                self.store.review_summary(summary['summary_id'], 'edited', invalid)

        summary_id = summary['summary_id']
        self.store.review_summary(summary_id, 'approved', None, 'Checked against the record.')
        self.assertEqual(json.loads(self.store.session_detail(session_code)['summaries'][0]['reviewed_summary_json']), draft)
        edited = {**draft, 'observed_actions': [{'text': 'The participant received a reply.',
                                               'evidence_ids': [detail['turns'][1]['turn_id']]}]}
        self.store.review_summary(summary_id, 'edited', edited)
        full_workbook = load_workbook(io.BytesIO(build_workbook(self.store.export_dataset())), read_only=True)
        summaries = list(full_workbook['08_AI_Summaries'].values)
        full_workbook.close()
        row = dict(zip(summaries[0], summaries[1]))
        self.assertEqual(row['summary_review_label'], 'AI-generated — Researcher Edited')
        self.assertIn(detail['turns'][1]['turn_id'], row['reviewed_observed_actions'])
        self.assertIn(detail['reflections'][1]['reflection_id'], row['self_reported_summary'])
        self.store.review_session(session_code, 'approved', 'included')
        workbook = load_workbook(io.BytesIO(build_workbook(self.store.export_dataset(True), True)), read_only=True)
        header, edited_row, pending_row = workbook['08_AI_Summaries'].values
        workbook.close()
        edited_record, pending_record = dict(zip(header, edited_row)), dict(zip(header, pending_row))
        self.assertFalse(edited_record['observed_actions_summary'])
        self.assertIn(detail['turns'][1]['turn_id'], edited_record['reviewed_observed_actions'])
        self.assertFalse(pending_record['reviewed_observed_actions'])
        self.store.review_summary(summary_id, 'rejected', None)
        updated = self.store.session_detail(session_code)['summaries'][0]
        self.assertEqual(updated['human_review_status'], 'rejected')
        self.assertIsNone(updated['reviewed_summary_json'])
        self.assertEqual(json.loads(updated['evidence_summary_json']), draft)
        with self.store.connect() as connection:
            audit = connection.execute("SELECT action FROM review_audit WHERE entity_type='ai_summary' ORDER BY rowid").fetchall()
            self.assertEqual([row['action'] for row in audit], ['approved', 'edited', 'rejected'])

        final = self.store.session_detail(session_code)
        for field in ('turns', 'decisions', 'task_responses', 'reflections'):
            self.assertEqual(final[field], before[field])

    def test_new_records_keep_research_data_without_generating_summaries(self):
        record = run.normalise_payload(self.fixtures[0])
        self.store.submit(record)
        detail = self.store.session_detail(record['session_code'])
        self.assertEqual(len(detail['task_responses']), 2)
        self.assertEqual(len(detail['reflections']), 8)
        self.assertTrue(detail['turns'])
        for row in detail['summaries']:
            self.assertEqual(row['analysis_note'], 'Automated research analysis is disabled.')
            self.assertEqual(row['ai_generated'], 0)
            self.assertIsNone(row['evidence_summary_json'])

    def test_human_review_controls_approved_export(self):
        self.store.submit(run.normalise_payload(self.fixtures[0]))
        detail = self.store.session_detail(self.fixtures[0]['session_code'])
        code = detail['coding'][0]
        reviewed = self.store.review_code(code['coding_id'], 'edited', 'other', 'Synthetic review test.')
        self.assertEqual(reviewed['reviewed_value'], 'other')
        self.assertEqual(self.store.export_dataset(True)['sessions'], [])
        self.store.review_session(self.fixtures[0]['session_code'], 'approved', 'included', 'Synthetic review complete.')
        approved = self.store.export_dataset(True)
        self.assertEqual(len(approved['sessions']), 1)
        self.assertEqual(len(approved['activities']), 2)

    def test_research_coding_is_provisional_not_a_score(self):
        self.store.submit(run.normalise_payload(self.fixtures[0]))
        coding = self.store.export_dataset()['coding']
        self.assertEqual(len(coding), 18)
        self.assertTrue(all(row['human_review_status'] == 'pending' for row in coding))
        prohibited = {'ethical_score','misconduct_probability','grade','academic_score'}
        self.assertFalse(prohibited.intersection({row['category'] for row in coding}))


if __name__ == '__main__':
    unittest.main()

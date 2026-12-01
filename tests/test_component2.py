"""End-to-end tests for the normalized Component 2 research system."""
import io
import json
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

import research_analysis
import run
from google_sheets_sync import GoogleSheetsSyncError, build_google_sheets_payload, sync_google_sheets
from research_export import SHEETS, build_workbook
from research_store import REFLECTION_QUESTIONS, ResearchStore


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
            self.store.submit(run.normalise_payload(record), analysis_enabled=False)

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
            self.assertEqual([row[0] for row in connection.execute('SELECT version FROM schema_migrations ORDER BY version')], [1, 2, 3, 4, 5])
            self.assertEqual(connection.execute("SELECT COUNT(*) FROM data_quality WHERE issue_code='incomplete_session'").fetchone()[0], 2)

    def test_exact_four_reflections_per_completed_activity(self):
        self.store.submit(run.normalise_payload(self.fixtures[0]), analysis_enabled=False)
        detail = self.store.session_detail(self.fixtures[0]['session_code'])
        for activity_id in (1, 2):
            rows = [row for row in detail['reflections'] if row['activity_id'] == activity_id]
            self.assertEqual([row['question_number'] for row in rows], [1,2,3,4])
            self.assertEqual([row['question_text'] for row in rows], REFLECTION_QUESTIONS)

    def test_activity_two_chatbot_is_optional_and_not_flagged_missing(self):
        record = json.loads(json.dumps(self.fixtures[0]))
        record['activities'][1]['turns'] = []
        normalized = run.normalise_payload(record)
        self.store.submit(normalized, analysis_enabled=False)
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
        self.assertNotIn('You are Maya', academic.call_args.args[0][0]['content'])

    def test_maya_corrects_an_invented_assignment_and_stale_meeting_cue(self):
        incorrect = 'It’s about literature. We can talk more about it when I meet you.'
        with patch.object(run, 'chat_reply', return_value=(incorrect, run.OPENAI_MODEL)) as model:
            for question in ('which assignment?', 'no i mean what is the assignment about?'):
                self.assertEqual(run.maya_reply('library', question, []),
                                 'It’s the short report about how AI can support learning without taking over your thinking.')
        self.assertEqual(model.call_count, 2)

    def test_openai_json_mode_requires_a_complete_reply(self):
        with patch.multiple(run, OPENAI_API_KEY='test-token', DEMO_PASSWORD='test-synthetic-invite', APPROVED=False):
            for finish in ('stop', 'length'):
                answer = '{"evidence_turn_ids":[]}'
                response = io.BytesIO(json.dumps({'model': run.OPENAI_MODEL, 'choices': [
                    {'finish_reason': finish, 'message': {'content': answer}}
                ]}).encode())
                with patch.object(run.urllib.request, 'urlopen', return_value=response) as upstream:
                    messages = [{'role': 'user', 'content': 'Return JSON.'}]
                    if finish == 'stop':
                        self.assertEqual(run.chat_reply(messages, 40, .1, json_mode=True), (answer, run.OPENAI_MODEL))
                    else:
                        with self.assertRaises(ValueError):
                            run.chat_reply(messages, 40, .1, json_mode=True)
                    payload = json.loads(upstream.call_args.args[0].data)
                    self.assertEqual(payload['response_format'], {'type': 'json_object'})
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

        with (patch.multiple(run, OPENAI_API_KEY='unit-test-token',
                             DEMO_PASSWORD=password, APPROVED=False, ADMIN_KEY='', STORE=self.store,
                             ANALYSIS_ENABLED=False, GOOGLE_SHEETS_ENABLED=False),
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
                self.assertEqual(request('POST', '/api/maya')[0], 400)
                self.assertEqual(request('POST', '/api/ai')[0], 400)
                self.assertEqual(request('POST', '/api/activity2/maya')[0], 400)
                self.assertEqual(request('POST', '/api/submit')[0], 403)
                self.assertEqual(request('POST', '/api/demo/access', data={'invite': 'invalid'})[0], 403)
                status, _, headers = request('POST', '/api/demo/access', data={'invite': password})
                self.assertEqual(status, 200)
                cookie_header = headers.get('Set-Cookie')
                self.assertIn('HttpOnly; Secure; SameSite=Strict', cookie_header)
                self.assertNotIn(password, cookie_header)
                demo_cookie = cookie_header.split(';', 1)[0]
                self.assertEqual(request('POST', '/api/submit', cookie=demo_cookie + '0')[0], 403)
                with patch.object(run.time, 'time', return_value=run.time.time() + run.DEMO_ACCESS_SECONDS + 1):
                    self.assertEqual(request('POST', '/api/submit', cookie=demo_cookie)[0], 403)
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
                    self.assertEqual(answer['accepted_document_context'], 'Fictional report draft' if activity['id'] == 1 else '')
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
                turns_header, *turn_rows = tables['04_AI_Turns']
                self.assertEqual(sum(row[turns_header.index('conversation_kind')] == 'scenario_dialogue' for row in turn_rows), 8)
                self.assertEqual(len(tables['05_Prompt_Response_Pairs']), 2)
                self.assertEqual(len(tables['07_Reflections']), 9)
                with (patch.multiple(run, GOOGLE_SHEETS_ENABLED=True, ADMIN_KEY='synthetic-admin-key'),
                      patch.object(run, 'sync_google_sheets', side_effect=GoogleSheetsSyncError('Google returned HTTP 401.')) as sync):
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
                    sync.return_value = {'ok': True, 'sheet_count': 12, 'row_count': 30}
                    status, data, _ = request('POST', '/api/research/sheets/sync', data={}, admin_key='synthetic-admin-key')
                    self.assertEqual(status, 200)
                    self.assertEqual(json.loads(data)['sheet_count'], 12)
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
        analysis_input = self.store.analysis_input(record['session_code'], 2)
        self.assertEqual([turn['turn_id'] for turn in analysis_input['dialogue_turns']],
                         [turn['turn_id'] for turn in detail['dialogue_turns']])
        question = next(turn for turn in detail['dialogue_turns'] if turn['content'] == 'is that even allowed?')
        self.assertFalse(any(row['source_turn_id'] == question['turn_id'] for row in detail['decisions']))
        self.assertEqual({row['decision_type'] for row in detail['decisions'] if row['self_reported']},
                         {'stated_advice', 'stated_disclosure', 'stated_disclosure_reason'})
        tables = build_google_sheets_payload(self.store.export_dataset(), 'test-sheet')['tables']
        self.assertTrue(any('is that even allowed?' in row for row in tables['04_AI_Turns']))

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

    def test_google_sheets_payload_matches_normalized_workbook(self):
        self.load_fixtures()
        payload = build_google_sheets_payload(
            self.store.export_dataset(),
            '1WfTkbz-3W6qvc_mY_BPFhAMYZ557e7Du'
        )
        self.assertEqual(payload['schema'], 'masul-component2-google-sheets-v1')
        self.assertTrue(payload['replace_snapshot'])
        self.assertEqual(list(payload['tables']), SHEETS)
        self.assertEqual(len(payload['tables']['01_Sessions']), 4)
        self.assertEqual(len(payload['tables']['02_Activities']), 5)
        self.assertEqual(len(payload['tables']['07_Reflections']), 13)
        self.assertIn('turn_id', payload['tables']['04_AI_Turns'][0])
        self.assertIn('final_ai_use_status', payload['tables']['08_AI_Summaries'][0])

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
                return b'{"ok":true,"sheet_count":12,"row_count":42}'

        with patch('google_sheets_sync.urllib.request.urlopen', return_value=FakeResponse()) as request:
            result = sync_google_sheets(
                self.store.export_dataset(),
                'https://script.google.com/macros/s/TEST_DEPLOYMENT/exec',
                'synthetic-test-secret-1234567890',
                '1WfTkbz-3W6qvc_mY_BPFhAMYZ557e7Du'
            )
        self.assertTrue(result['ok'])
        self.assertEqual(result['sheet_count'], 12)
        sent_request = request.call_args.args[0]
        sent_payload = json.loads(sent_request.data.decode('utf-8'))
        self.assertEqual(sent_payload['webhook_secret'], 'synthetic-test-secret-1234567890')
        self.assertEqual(set(sent_payload['tables']), set(SHEETS))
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
        self.store.submit(run.normalise_payload(record), analysis_enabled=False)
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
        analysis_input = self.store.analysis_input(record['session_code'], 1)
        self.assertNotIn('normalized_observation', analysis_input)
        self.assertEqual(len(analysis_input['decisions']), 1)
        self.assertEqual(len(analysis_input['turns']), 4)
        self.assertEqual(len(analysis_input['reflections']), 4)

    def test_openai_summary_preserves_evidence_and_excludes_ineligible_sessions(self):
        self.store.submit(run.normalise_payload(self.fixtures[0]), analysis_enabled=True)
        session_code = self.fixtures[0]['session_code']
        with self.store.connect() as connection:
            connection.execute("UPDATE ai_summaries SET prompt_summary='Archived text', model_name='archived-model', "
                               "generation_status='generated' WHERE session_code=? AND activity_id=1", (session_code,))
        before = self.store.session_detail(session_code)

        def generate_summary(messages, **kwargs):
            payload = json.loads(messages[-1]['content'])
            record = payload['activity_record']
            aid = record['activity']['activity_id']
            self.assertEqual(len(record['reflections']), 4)
            self.assertEqual(len(record['turns']), 4 if aid == 1 else 2)
            self.assertEqual(record['turns'][1]['follow_up_to_turn_id'], record['turns'][0]['turn_id'])
            self.assertTrue(all(f'A{aid}' in turn['turn_id'] for turn in record['turns']))
            self.assertTrue(record['decisions'])
            self.assertTrue(record['task_response']['response_text'])
            self.assertNotIn('normalized_observation', record)
            result = {
                'observed_actions': [{'text': 'The participant sent a question and received a reply.',
                                      'evidence_ids': [turn['turn_id'] for turn in record['turns'][:2]]}],
                'self_reported': [{'text': 'The participant described how they would handle the output.',
                                   'evidence_ids': [record['reflections'][1]['reflection_id']]}],
            }
            return json.dumps(result), run.OPENAI_MODEL

        with patch.object(run, 'chat_reply', side_effect=generate_summary) as generate:
            outcomes = research_analysis.analyze_pending(self.store, generate, session_code)
        self.assertIs(generate.call_args.kwargs['json_mode'], True)
        self.assertEqual([(row['activity_id'], row['status']) for row in outcomes], [(1, 'generated'), (2, 'generated')])
        detail = self.store.session_detail(session_code)
        for field in ('turns', 'decisions', 'task_responses', 'reflections'):
            self.assertEqual(detail[field], before[field])
        summary = detail['summaries'][0]
        self.assertEqual(summary['human_review_status'], 'pending')
        self.assertEqual(summary['evidence_model_name'], run.OPENAI_MODEL)
        self.assertEqual((summary['prompt_summary'], summary['model_name']), ('Archived text', 'archived-model'))
        draft = json.loads(summary['evidence_summary_json'])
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
        tables = build_google_sheets_payload(self.store.export_dataset(), 'test-sheet')['tables']
        summaries = tables['08_AI_Summaries']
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

        other = json.loads(json.dumps(self.fixtures[0]))
        other['session_code'] = str(uuid.uuid4())
        for activity in other['activities']:
            activity['conversation_id'] += '_INELIGIBLE'
            activity['decisions'] = []
            activity['turns'] = []
        self.store.submit(run.normalise_payload({**other, 'client_version': run.LIVE_CLIENT_VERSION}))
        with self.store.connect() as connection:
            connection.execute("UPDATE sessions SET mode='live', synthetic=0 WHERE session_code=?", (other['session_code'],))
        with patch.object(run, 'chat_reply') as generate:
            self.assertEqual(research_analysis.analyze_pending(self.store, generate, other['session_code']), [])
            generate.assert_not_called()

    def test_completed_activity_without_chat_can_report_missing_evidence(self):
        record = json.loads(json.dumps(self.fixtures[0]))
        record['client_version'] = run.LIVE_CLIENT_VERSION
        record['activities'][0]['turns'] = []
        record['activities'][1]['turns'] = []
        self.store.submit(run.normalise_payload(record), analysis_enabled=True)
        activity = self.store.analysis_input(record['session_code'], 1)['activity']
        result = {
            'observed_actions': [{'text': 'Academic AI chat was Not observed.', 'evidence_ids': [activity['activity_pk']]}],
            'self_reported': [{'text': 'Unclear', 'evidence_ids': []}],
        }
        with patch.object(run, 'chat_reply', return_value=(json.dumps(result), run.OPENAI_MODEL)) as generate:
            outcomes = research_analysis.analyze_pending(self.store, generate, record['session_code'], 1)
        sent = json.loads(generate.call_args.args[0][-1]['content'])
        self.assertEqual(sent['activity_record']['turns'], [])
        self.assertEqual(outcomes[0]['status'], 'generated')
        tables = build_google_sheets_payload(self.store.export_dataset(), 'test-sheet')['tables']
        summaries = tables['08_AI_Summaries']
        row = dict(zip(summaries[0], summaries[1]))
        self.assertEqual(row['summary_review_label'], 'AI-generated — Pending Researcher Review')
        self.assertIn('Not observed', row['observed_actions_summary'])
        self.assertEqual(row['self_reported_summary'], 'Unclear')

    def test_openai_summary_with_invalid_evidence_can_be_retried(self):
        self.store.submit(run.normalise_payload(self.fixtures[0]), analysis_enabled=True)
        session_code = self.fixtures[0]['session_code']
        sample = {
            'observed_actions': [{'text': 'The participant sent a prompt.', 'evidence_ids': ['absent-turn']}],
            'self_reported': [{'text': 'Unclear', 'evidence_ids': []}],
        }
        with patch.object(run, 'chat_reply', return_value=(json.dumps(sample), run.OPENAI_MODEL)) as generate:
            outcomes = research_analysis.analyze_pending(self.store, generate, session_code, 1)
        self.assertEqual(outcomes[0]['status'], 'error')
        row = self.store.session_detail(session_code)['summaries'][0]
        self.assertIsNone(row['evidence_summary_json'])
        self.assertIn('Retry analysis.', row['analysis_note'])
        self.assertEqual(len(self.store.pending_analysis(session_code, 1)), 1)

    def test_openai_unavailable_keeps_raw_data_and_marks_pending(self):
        self.store.submit(run.normalise_payload(self.fixtures[0]), analysis_enabled=True)
        with patch.object(run, 'chat_reply', side_effect=OSError('offline')) as generate:
            outcomes = research_analysis.analyze_pending(self.store, generate, self.fixtures[0]['session_code'], 2)
        self.assertEqual(outcomes[0]['status'], 'pending_model_unavailable')
        detail = self.store.session_detail(self.fixtures[0]['session_code'])
        self.assertEqual(len([turn for turn in detail['turns'] if turn['activity_id'] == 2]), 2)
        self.assertIsNone(next(row for row in detail['summaries'] if row['activity_id'] == 2)['evidence_summary_json'])

    def test_human_review_controls_approved_export(self):
        self.store.submit(run.normalise_payload(self.fixtures[0]), analysis_enabled=False)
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
        self.store.submit(run.normalise_payload(self.fixtures[0]), analysis_enabled=False)
        coding = self.store.export_dataset()['coding']
        self.assertEqual(len(coding), 18)
        self.assertTrue(all(row['human_review_status'] == 'pending' for row in coding))
        prohibited = {'ethical_score','misconduct_probability','grade','academic_score'}
        self.assertFalse(prohibited.intersection({row['category'] for row in coding}))


if __name__ == '__main__':
    unittest.main()

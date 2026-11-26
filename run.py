#!/usr/bin/env python3
"""MASUL Component 2 local prototype: synthetic/demo-only by default."""
from __future__ import annotations

import argparse
import hmac
import json
import os
import re
import threading
import urllib.request
from datetime import datetime, timezone
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from google_sheets_sync import GoogleSheetsSyncError, sync_google_sheets
from research_analysis import analyze_pending
from research_export import build_workbook
from research_store import GUIDED_CLIENT_VERSION, ResearchStore, requires_ai_exchange

ROOT = Path(__file__).resolve().parent
STATIC = ROOT / 'static'
HOST = os.environ.get('MASUL_HOST', '127.0.0.1')
PORT = int(os.environ.get('PORT') or os.environ.get('MASUL_PORT', '8766'))
APPROVED = os.environ.get('MASUL_APPROVED', '') == '1'
APPROVED_DIR_SETTING = os.environ.get('MASUL_APPROVED_DIR', '').strip()
APPROVED_DIR = Path(APPROVED_DIR_SETTING) if APPROVED and APPROVED_DIR_SETTING else None
DATA_DIR_SETTING = os.environ.get('MASUL_DATA_DIR', '').strip()
DATA_DIR = Path(DATA_DIR_SETTING) if DATA_DIR_SETTING else None
ADMIN_KEY = os.environ.get('MASUL_ADMIN_KEY', '')
MODEL = os.environ.get('MASUL_OLLAMA_MODEL', 'qwen2.5:3b')
OLLAMA = os.environ.get('MASUL_OLLAMA_URL', 'http://127.0.0.1:11434').rstrip('/')
ANALYSIS_ENABLED = os.environ.get('MASUL_ANALYSIS_ENABLED', '') == '1'
GOOGLE_SHEETS_ID = os.environ.get('MASUL_GOOGLE_SHEETS_ID', '1WfTkbz-3W6qvc_mY_BPFhAMYZ557e7Du').strip()
GOOGLE_SHEETS_WEBHOOK_URL = os.environ.get('MASUL_GOOGLE_SHEETS_WEBHOOK_URL', '').strip()
GOOGLE_SHEETS_SECRET = os.environ.get('MASUL_GOOGLE_SHEETS_SECRET', '')
GOOGLE_SHEETS_FLAG = os.environ.get('MASUL_GOOGLE_SHEETS_ENABLED', '').strip()
GOOGLE_SHEETS_CONFIGURED = bool(GOOGLE_SHEETS_WEBHOOK_URL and len(GOOGLE_SHEETS_SECRET) >= 24 and GOOGLE_SHEETS_ID)
GOOGLE_SHEETS_ENABLED = GOOGLE_SHEETS_FLAG == '1' or (GOOGLE_SHEETS_FLAG == '' and GOOGLE_SHEETS_CONFIGURED)
PROTOCOL_VERSION = 'component2-protocol-v1.0-interface-adaptation-pending-pi-review'
DB_PATH = ((APPROVED_DIR / 'masul_component2.sqlite3') if APPROVED_DIR else
           ((DATA_DIR / 'masul_component2_demo.sqlite3') if DATA_DIR else (ROOT / '.tmp' / 'masul_component2_demo.sqlite3')))
DEMO_XLSX = ((DATA_DIR / 'MASUL_Component2_DEMO_REVIEW_REQUIRED.xlsx') if DATA_DIR else
             (ROOT / 'MASUL_Component2_DEMO_REVIEW_REQUIRED.xlsx'))
EXPORT_LOCK = threading.Lock()

FORBIDDEN_KEYS = {
    'name','email','phone','ip','address','username','character','avatar','drink','breakfast',
    'date_of_birth','birthdate','morning','travel','audio','volume','timing','duration','interview',
    'component3_consent','grade','student_number','course_identifier','real_assignment',
    'approach1','approach2','after1','after2','final_response','initial_choice','outcome'
}
MASKS = [
    (re.compile(r'(?i)\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b'), '[REDACTED EMAIL]'),
    (re.compile(r'(?i)\b(?:https?://|www\.)\S+'), '[REDACTED URL]'),
    (re.compile(r'(?i)\b(?:student\s*(?:id|number)|sid)\s*[:#-]?\s*[A-Z0-9-]{5,}\b'), '[REDACTED ID]'),
    (re.compile(r'(?<!\w)\+?\d[\d\s().-]{8,}\d(?!\w)'), '[REDACTED NUMBER]'),
]

ACTIVITY_CONTEXTS = {
    1: ('The student is completing a fictional, non-assessed short report: "How can students use generative AI responsibly '
        'to support learning without replacing their own thinking?" They may seek clarification, brainstorming, explanation, '
        'planning, editing, revision or feedback. Do not write a final submission-ready report for them.'),
    2: ('The student is considering a fictional polished AI answer whose references have not been verified and whether using it '
        'would be acceptable. Help them explore the dilemma neutrally without deciding for them or claiming a reference is false.')
}

MAYA_LINES = {
    'phone': ('See you by the library steps!', 'Got it. I’ll wait just outside the library.'),
    'workspace': ('Here’s your workspace. The brief, document, chat and resources each have their own tab. Your draft stays here when you switch.',
                  'This is our workspace. Open any tab to switch tools. Your document stays here while you move around.'),
    'reflection': ('This screen has four questions about the activity you just finished. Take your time.',
                   'There are four short reflection questions on this screen. Take them one at a time.'),
    'privacy': ('Review the three confirmations here. You can still leave without submitting.',
                'This is the privacy check. If you choose to submit, review each of the three confirmations first.'),
    'general': ('Want a hand finding something? I can explain how this screen works.',
                'The options on this screen take you through the story. The clock is just story time.'),
}


def redact_text(value, limit=8000):
    text = str(value if isinstance(value, str) else '')[:limit].replace('\x00', '')
    count = 0
    for regex, replacement in MASKS:
        text, found = regex.subn(replacement, text)
        count += found
    return text, count


def clean_text(value, limit=8000):
    """Compatibility helper returning only the de-identified text."""
    return redact_text(value, limit)[0]


def contains_forbidden_key(value):
    if isinstance(value, dict):
        return any(str(key).lower() in FORBIDDEN_KEYS or contains_forbidden_key(item) for key, item in value.items())
    if isinstance(value, list):
        return any(contains_forbidden_key(item) for item in value)
    return False


def _keys(record, allowed, label):
    extras = set(record) - set(allowed)
    if extras:
        raise ValueError(f'Unexpected {label} field(s): {", ".join(sorted(extras))}.')


def normalise_payload(body):
    if not isinstance(body, dict) or contains_forbidden_key(body):
        raise ValueError('Identifying, story-only, audio, grading, interview, and Component 3 fields are prohibited.')
    _keys(body, {'session_code','component2_consent','protocol_version','client_version','activities'}, 'session')
    if not re.fullmatch(r'[0-9a-f]{8}-[0-9a-f-]{20,50}', str(body.get('session_code', ''))):
        raise ValueError('Missing anonymous session code.')
    if body.get('component2_consent') is not True:
        raise ValueError('Component 2 informed consent is required before submission.')
    activities = body.get('activities')
    if not isinstance(activities, list) or not 1 <= len(activities) <= 2:
        raise ValueError('One or two Component 2 activity records are required.')
    output = {
        'session_code': body['session_code'], 'component2_consent': True,
        'protocol_version': str(body.get('protocol_version') or PROTOCOL_VERSION)[:100],
        'client_version': str(body.get('client_version') or 'story-client-v2')[:100], 'activities': []
    }
    if output['client_version'] == GUIDED_CLIENT_VERSION and len(activities) != 2:
        raise ValueError('Complete both activities before submitting.')
    for expected, activity in enumerate(activities, 1):
        if not isinstance(activity, dict):
            raise ValueError('Invalid activity record.')
        _keys(activity, {'id','scenario','tool','conversation_id','completion_status','decisions','turns','task_response','reflections','selfcheck','redaction_count'}, 'activity')
        aid = int(activity.get('id', 0))
        if aid != expected or aid not in (1, 2) or activity.get('scenario') != ('A' if aid == 1 else 'B'):
            raise ValueError('Only the fixed Component 2 scenarios A and B are accepted, in order.')
        conversation = str(activity.get('conversation_id', ''))[:120]
        if not re.fullmatch(r'[A-Za-z0-9_-]{12,120}', conversation):
            raise ValueError('Invalid anonymous conversation identifier.')
        clean_activity = {
            'id': aid, 'scenario': activity['scenario'], 'tool': str(activity.get('tool') or 'Qwen via Ollama')[:100],
            'conversation_id': conversation, 'completion_status': 'complete' if activity.get('completion_status') == 'complete' else 'incomplete',
            'decisions': [], 'turns': [], 'task_response': {}, 'reflections': [],
            'selfcheck': bool(activity.get('selfcheck')), 'redaction_count': int(activity.get('redaction_count') or 0)
        }
        for decision in activity.get('decisions', [])[:20]:
            _keys(decision, {'decision_id','decision_type','scenario_context','options_presented','selected_option_id','selected_option_label','observed_action','self_reported'}, 'decision')
            context, context_count = redact_text(decision.get('scenario_context'), 1000)
            label, label_count = redact_text(decision.get('selected_option_label'), 300)
            options = []
            for option in decision.get('options_presented', [])[:12]:
                if not isinstance(option, dict):
                    continue
                option_label, option_count = redact_text(option.get('label'), 300)
                options.append({'id': str(option.get('id', ''))[:100], 'label': option_label})
                clean_activity['redaction_count'] += option_count
            clean_activity['redaction_count'] += context_count + label_count
            clean_activity['decisions'].append({
                'decision_id': str(decision.get('decision_id') or f'{conversation}-D{len(clean_activity["decisions"])+1}')[:180],
                'decision_type': str(decision.get('decision_type') or 'other')[:80], 'scenario_context': context,
                'options_presented': options, 'selected_option_id': str(decision.get('selected_option_id', ''))[:100],
                'selected_option_label': label, 'observed_action': 'selected_option', 'self_reported': False
            })
        for number, turn in enumerate(activity.get('turns', [])[:80], 1):
            _keys(turn, {'turn_id','role','content','model','simulated','follow_up_to_turn_id','created_at','redaction_count','document_context'}, 'AI turn')
            role = turn.get('role')
            if role not in ('user','student','assistant','ai'):
                raise ValueError('Invalid AI message role.')
            content, count = redact_text(turn.get('content'), 8000)
            turn_document, document_count = redact_text(turn.get('document_context'), 12000)
            clean_activity['redaction_count'] += count + document_count
            clean_activity['turns'].append({
                'turn_id': str(turn.get('turn_id') or f'{conversation}-T{number}')[:180], 'role': role, 'content': content,
                'model': str(turn.get('model') or MODEL)[:120], 'simulated': bool(turn.get('simulated')),
                'follow_up_to_turn_id': str(turn.get('follow_up_to_turn_id') or '')[:180] or None,
                'created_at': str(turn.get('created_at') or datetime.now(timezone.utc).isoformat(timespec='seconds'))[:50],
                'redaction_count': int(turn.get('redaction_count') or 0) + count + document_count,
                'document_context': turn_document
            })
        task = activity.get('task_response') or {}
        if isinstance(task, str):
            task = {'text': task}
        _keys(task, {'text','redaction_count'}, 'task response')
        task_text, task_count = redact_text(task.get('text'), 12000)
        clean_activity['redaction_count'] += task_count
        clean_activity['task_response'] = {'text': task_text, 'redaction_count': int(task.get('redaction_count') or 0) + task_count}
        for reflection in activity.get('reflections', [])[:4]:
            if isinstance(reflection, str):
                reflection = {'answer': reflection}
            _keys(reflection, {'answer','redaction_count'}, 'reflection')
            answer, count = redact_text(reflection.get('answer'), 6000)
            clean_activity['redaction_count'] += count
            clean_activity['reflections'].append({'answer': answer, 'redaction_count': int(reflection.get('redaction_count') or 0) + count})
        if APPROVED and any(turn['simulated'] for turn in clean_activity['turns']):
            raise ValueError('Scripted AI output cannot enter approved research storage.')
        if output['client_version'] == GUIDED_CLIENT_VERSION and clean_activity['completion_status'] != 'complete':
            raise ValueError('Complete both activities before submitting.')
        if clean_activity['completion_status'] == 'complete':
            if APPROVED or requires_ai_exchange(aid, output['client_version']):
                strict_pair = output['client_version'] == GUIDED_CLIENT_VERSION
                prompt_ids = set()
                exchange = False
                for turn in clean_activity['turns']:
                    if not turn['content'].strip():
                        continue
                    if turn['role'] in ('user', 'student'):
                        prompt_ids.add(turn['turn_id'])
                    elif prompt_ids and (not strict_pair or turn['follow_up_to_turn_id'] in prompt_ids):
                        exchange = True
                        break
                if not exchange:
                    raise ValueError(f'A complete Activity {aid} record requires at least one complete AI exchange.')
            if not clean_activity['task_response']['text'].strip() or len(clean_activity['reflections']) != 4 or any(not item['answer'].strip() for item in clean_activity['reflections']) or not clean_activity['selfcheck']:
                raise ValueError('A complete activity requires its fictional response, four reflections, and privacy self-check.')
        output['activities'].append(clean_activity)
    return output


def call_ollama(prompt, history=None, activity_id=1, document_context=''):
    system = ('You are the local AI assistant inside a controlled fictional Component 2 activity. '
              + ACTIVITY_CONTEXTS[int(activity_id)] + ' The activity context is already known, so if the student says only '
              '"help me understand my assignment", explain this fictional task directly instead of asking for their subject or real assignment. '
              'Never reproduce the protocol as a student message, invent prompts on the student\'s behalf, judge, grade, score, label misconduct, '
              'request identifiers, or claim an unverified citation is authentic or false. Respond naturally to the student\'s exact prompt '
              'and do not steer them toward a preferred research decision.')
    messages = [{'role': 'system', 'content': system}]
    if document_context.strip():
        messages.append({'role': 'system', 'content': 'Current fictional document context supplied by the workspace:\n' + document_context})
    for item in (history or [])[-14:]:
        if item.get('role') in ('user','assistant'):
            content, _ = redact_text(item.get('content'), 4500)
            messages.append({'role': item['role'], 'content': content})
    vague_activity_help = int(activity_id) == 1 and 'assignment' in prompt.lower() and any(
        word in prompt.lower() for word in ('help', 'understand', 'explain')
    )
    response_direction = (
        'Explain the known fictional assignment briefly and factually. Do not propose a prompt, tell the student how to choose, or ask a follow-up question.'
        if vague_activity_help else
        'Respond directly using the known fictional activity context.'
    )
    contextual_request = (
        response_direction + ' Do not ask for their subject, real assignment, or the task details. '
        'Do not echo this wrapper or write a final submission-ready answer.\n\nSTUDENT MESSAGE (preserve its meaning):\n' + prompt
    )
    messages.append({'role': 'user', 'content': contextual_request})
    request = urllib.request.Request(OLLAMA + '/api/chat', data=json.dumps({
        'model': MODEL, 'messages': messages, 'stream': False, 'options': {'temperature': 0.55, 'num_predict': 450}
    }).encode(), headers={'Content-Type': 'application/json'}, method='POST')
    with urllib.request.urlopen(request, timeout=60) as response:
        return json.load(response)['message']['content']


def maya_reply(cue):
    """Choose a vetted narrative line using only an authored scene cue."""
    lines = MAYA_LINES[cue]
    request = urllib.request.Request(OLLAMA + '/api/chat', data=json.dumps({
        'model': MODEL, 'stream': False,
        'messages': [
            {'role': 'system', 'content': 'Select a warm, natural line for Maya. Reply with only the digit 1 or 2.'},
            {'role': 'user', 'content': f'Story cue: {cue}\n1. {lines[0]}\n2. {lines[1]}'}
        ],
        'options': {'temperature': 0.35, 'num_predict': 6}
    }).encode(), headers={'Content-Type': 'application/json'}, method='POST')
    try:
        with urllib.request.urlopen(request, timeout=12) as response:
            selected = json.load(response)['message']['content'].strip()
    except (OSError, ValueError, KeyError, TypeError, AttributeError):
        selected = '1'
    return lines[1] if selected == '2' else lines[0]


def offline_response(prompt, activity_id=1, document_context=''):
    lower = prompt.lower()
    if int(activity_id) == 1 and ('assignment' in lower or 'understand' in lower):
        return ('Scripted demo: The fictional assignment asks you to explain how AI can support learning while the student remains '
                'responsible for understanding, checking, deciding and writing. Distinguish learning support, such as explanations or '
                'feedback, from replacing the student\'s thinking. This is guidance, not a finished report.')
    if int(activity_id) == 1 and document_context.strip() and any(word in lower for word in ('feedback','review','check')):
        return ('Scripted demo: Review whether the current draft explains both helpful learning support and the point where AI begins '
                'to replace student thinking. The student should keep the final wording and decisions their own.')
    if any(word in lower for word in ('reference','verify','check','source')):
        return 'This scripted demo cannot verify a source. A researcher can observe that you asked about checking, while whether a check was completed remains unclear.'
    if any(word in lower for word in ('brainstorm','idea','plan')):
        return 'Scripted demo: possible functions include brainstorming a few directions, planning a structure, or asking for an explanation before writing independently.'
    return 'Scripted demo: AI can offer an explanation or starting point, but the saved record should distinguish its output from the student’s own fictional response.'


def authorised(headers):
    if not ADMIN_KEY:
        return not APPROVED
    return hmac.compare_digest(headers.get('X-MASUL-Admin', ''), ADMIN_KEY)


def save_demo_excel_snapshot():
    """Keep a researcher-facing workbook; demo records are synthetic only."""
    if APPROVED:
        return None
    data = build_workbook(STORE.export_dataset(False), False)
    temporary = DEMO_XLSX.with_name('MASUL_Component2_snapshot.tmp.xlsx')
    temporary.parent.mkdir(parents=True, exist_ok=True)
    with EXPORT_LOCK:
        temporary.write_bytes(data)
        temporary.replace(DEMO_XLSX)
    return DEMO_XLSX


STORE = None


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(STATIC), **kwargs)

    def log_message(self, format, *args):
        pass

    def end_headers(self):
        self.send_header('X-Content-Type-Options', 'nosniff'); self.send_header('Referrer-Policy', 'no-referrer')
        self.send_header('Cache-Control', 'no-store')
        self.send_header('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'")
        super().end_headers()

    def send_json(self, status, value):
        data = json.dumps(value, ensure_ascii=False).encode('utf-8')
        try:
            self.send_response(status)
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            # Moving to another screen can cancel a pending Maya or status request.
            return

    def read_json(self):
        length = int(self.headers.get('Content-Length', 0))
        if length < 1 or length > 2_000_000:
            raise ValueError('Request outside allowed size.')
        return json.loads(self.rfile.read(length))

    def do_GET(self):
        parsed = urlsplit(self.path)
        if parsed.path == '/api/status':
            online = False
            try:
                with urllib.request.urlopen(OLLAMA + '/api/tags', timeout=.8) as response:
                    online = response.status == 200
            except Exception:
                pass
            return self.send_json(200, {'demo': not APPROVED, 'synthetic_only': not APPROVED, 'model': MODEL, 'model_server_online': online,
                                        'analysis_enabled': ANALYSIS_ENABLED, 'approved_storage_enabled': APPROVED,
                                        'google_sheets_sync_enabled': GOOGLE_SHEETS_ENABLED, 'protocol_version': PROTOCOL_VERSION})
        if parsed.path.startswith('/api/research/'):
            if not authorised(self.headers):
                return self.send_json(403, {'error': 'Researcher authorisation required.'})
            if parsed.path == '/api/research/overview':
                return self.send_json(200, STORE.overview())
            if parsed.path == '/api/research/sessions':
                return self.send_json(200, {'sessions': STORE.list_sessions()})
            if parsed.path == '/api/research/session':
                code = parse_qs(parsed.query).get('session_code', [''])[0]
                detail = STORE.session_detail(code)
                return self.send_json(200 if detail else 404, detail or {'error': 'Session not found.'})
            return self.send_json(404, {'error': 'Not found.'})
        if parsed.path == '/':
            self.path = '/index.html'
        return super().do_GET()

    def do_POST(self):
        route = urlsplit(self.path).path
        try:
            body = self.read_json()
        except Exception:
            return self.send_json(400, {'error': 'Invalid request.'})
        if not isinstance(body, dict):
            return self.send_json(400, {'error': 'Invalid request.'})
        if route == '/api/maya':
            cue = body.get('cue')
            if set(body) != {'cue'} or not isinstance(cue, str) or cue not in MAYA_LINES:
                return self.send_json(400, {'error': 'Unknown story cue.'})
            return self.send_json(200, {'text': maya_reply(cue)})
        if route == '/api/ai':
            prompt, count = redact_text(body.get('prompt'), 4500)
            try:
                activity_id = int(body.get('activity_id', 0))
            except (TypeError, ValueError):
                activity_id = 0
            document_context, document_redactions = redact_text(body.get('document_context'), 12000)
            if body.get('mode', 'chat') != 'chat' or not prompt.strip() or activity_id not in (1, 2):
                return self.send_json(400, {'error': 'A Component 2 prompt is required.'})
            try:
                answer, answer_count = redact_text(call_ollama(prompt, body.get('history'), activity_id, document_context), 8000)
                return self.send_json(200, {'text': answer, 'accepted_prompt': prompt, 'redaction_count': count,
                                            'accepted_document_context': document_context, 'document_redaction_count': document_redactions,
                                            'response_redaction_count': answer_count,
                                            'model': MODEL, 'simulated': False})
            except Exception:
                if APPROVED:
                    return self.send_json(503, {'error': 'The approved AI service is temporarily unavailable.'})
                answer, _ = redact_text(offline_response(prompt, activity_id, document_context), 8000)
                return self.send_json(200, {'text': answer, 'accepted_prompt': prompt, 'redaction_count': count,
                                            'accepted_document_context': document_context, 'document_redaction_count': document_redactions,
                                            'response_redaction_count': 0,
                                            'model': 'Scripted offline demo', 'simulated': True})
        if route == '/api/submit':
            try:
                payload = normalise_payload(body)
                result = STORE.submit(payload, analysis_enabled=ANALYSIS_ENABLED)
            except ValueError as error:
                return self.send_json(400, {'error': str(error)})
            excel_saved = None
            excel_warning = None
            sheets_result = {'enabled': GOOGLE_SHEETS_ENABLED, 'synced': False}
            if GOOGLE_SHEETS_ENABLED:
                try:
                    synced = sync_google_sheets(
                        STORE.export_dataset(False), GOOGLE_SHEETS_WEBHOOK_URL,
                        GOOGLE_SHEETS_SECRET, GOOGLE_SHEETS_ID
                    )
                    sheets_result.update({'synced': True, 'sheet_count': synced['sheet_count'], 'row_count': synced['row_count']})
                except GoogleSheetsSyncError:
                    excel_warning = 'The Google Sheet could not be updated. The normalized record was preserved for researcher export and retry.'
            if not APPROVED and (not GOOGLE_SHEETS_ENABLED or not sheets_result['synced']):
                try:
                    save_demo_excel_snapshot()
                    excel_saved = True
                except OSError:
                    excel_saved = False
                    local_warning = 'The Excel fallback is open or unavailable. Close it and use Researcher > Export complete workbook.'
                    excel_warning = f'{excel_warning} {local_warning}'.strip() if excel_warning else local_warning
            if ANALYSIS_ENABLED and not result['duplicate']:
                threading.Thread(target=analyze_pending, args=(STORE, OLLAMA, MODEL, payload['session_code']), daemon=True).start()
            return self.send_json(200, {'ok': True, 'mode': 'approved' if APPROVED else 'demo', 'excel_saved': excel_saved,
                                        'google_sheets': sheets_result, 'warning': excel_warning, **result})
        if route.startswith('/api/research/') or route == '/api/export':
            if not authorised(self.headers):
                return self.send_json(403, {'error': 'Researcher authorisation required.'})
            try:
                if route == '/api/research/analyze':
                    if not ANALYSIS_ENABLED:
                        return self.send_json(409, {'error': 'Automated research analysis is disabled pending PI approval.'})
                    outcomes = analyze_pending(STORE, OLLAMA, MODEL, body.get('session_code'), body.get('activity_id'), limit=10)
                    return self.send_json(200, {'ok': True, 'outcomes': outcomes})
                if route == '/api/research/coding/review':
                    return self.send_json(200, STORE.review_code(body.get('coding_id',''), body.get('status',''), body.get('reviewed_value'), body.get('note','')))
                if route == '/api/research/session/review':
                    return self.send_json(200, STORE.review_session(body.get('session_code',''), body.get('privacy_review_status',''), body.get('exclusion_status',''), body.get('note','')))
                if route == '/api/export':
                    approved_only = body.get('scope') == 'review_approved'
                    data = build_workbook(STORE.export_dataset(approved_only), approved_only)
                    if APPROVED:
                        filename = f'MASUL_Component2_{"APPROVED" if approved_only else "REVIEW_REQUIRED"}_{datetime.now(timezone.utc):%Y%m%d_%H%M%S}.xlsx'
                        (APPROVED_DIR / filename).write_bytes(data)
                        return self.send_json(200, {'ok': True, 'filename': filename, 'message': 'Workbook written to approved storage.'})
                    filename = 'MASUL_Component2_DEMO_APPROVED.xlsx' if approved_only else 'MASUL_Component2_DEMO_REVIEW_REQUIRED.xlsx'
                    if not approved_only:
                        with EXPORT_LOCK:
                            DEMO_XLSX.write_bytes(data)
                    self.send_response(200); self.send_header('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
                    self.send_header('Content-Disposition', f'attachment; filename="{filename}"'); self.send_header('Content-Length', str(len(data)))
                    self.end_headers(); self.wfile.write(data); return
            except (ValueError, KeyError) as error:
                return self.send_json(400, {'error': str(error)})
        return self.send_json(404, {'error': 'Not found.'})


def initialise():
    global STORE
    if APPROVED and (not ADMIN_KEY or not APPROVED_DIR_SETTING or not APPROVED_DIR or not APPROVED_DIR.is_dir()):
        raise SystemExit('Approved mode requires MASUL_ADMIN_KEY and an existing approved university-storage directory.')
    if DATA_DIR:
        DATA_DIR.mkdir(parents=True, exist_ok=True)
    if GOOGLE_SHEETS_ENABLED and (not GOOGLE_SHEETS_WEBHOOK_URL or len(GOOGLE_SHEETS_SECRET) < 24 or not GOOGLE_SHEETS_ID):
        raise SystemExit('Google Sheets sync requires MASUL_GOOGLE_SHEETS_WEBHOOK_URL, MASUL_GOOGLE_SHEETS_SECRET (24+ characters), and MASUL_GOOGLE_SHEETS_ID.')
    STORE = ResearchStore(DB_PATH, ROOT / 'migrations' / '001_component2_research.sql', 'live' if APPROVED else 'demo')


def main():
    parser = argparse.ArgumentParser(description='MASUL Component 2 research prototype')
    parser.add_argument('--export', action='store_true', help='Export the current database without starting the server')
    parser.add_argument('--approved-only', action='store_true', help='Export only privacy-approved/included sessions')
    args = parser.parse_args(); initialise()
    if args.export:
        destination = (APPROVED_DIR / 'MASUL_Component2_export.xlsx') if APPROVED else DEMO_XLSX
        destination.write_bytes(build_workbook(STORE.export_dataset(args.approved_only), args.approved_only))
        print(f'Workbook written: {destination}'); return
    print(f'\nMASUL Between the Lines — {"APPROVED CONFIGURATION" if APPROVED else "SYNTHETIC / DEMO ONLY"}')
    print(f'Open http://{HOST}:{PORT}/'); print(f'Database: {DB_PATH}')
    print(f'Qwen analysis: {"enabled" if ANALYSIS_ENABLED else "disabled pending PI approval"}\n')
    if GOOGLE_SHEETS_ENABLED:
        print('Google Sheets sync: enabled\n')
    else:
        print('Google Sheets sync: disabled — this process was started without the secret. Stop it and run .\\START_MASUL_GOOGLE_SHEETS.bat\n')
    ThreadingHTTPServer((HOST, PORT), Handler).serve_forever()


if __name__ == '__main__':
    main()

"""Normalised, synthetic-only Component 2 research store."""
from __future__ import annotations

import hashlib
import json
import re
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from difflib import SequenceMatcher
from pathlib import Path

from research_analysis import evidence_by_section, validate_summary
from research_privacy import redact_text

REFLECTION_QUESTIONS = [
    'What was your main purpose in using AI for this activity?',
    'Did you change, reject, verify, or directly accept any AI output? Briefly explain.',
    'Would you acknowledge or disclose AI use in this situation? Why or why not?',
    'What, if any, academic integrity risk did you notice in this activity?'
]

CODING_VERSION = 'component2-provisional-v1'
OBSERVATION_METHOD = 'saved_event_and_5_word_phrase_overlap_v1'
GUIDED_CLIENT_VERSION = 'story-client-v3'
REQUIRED_LIVE_CLIENT_VERSION = 'story-client-v4'
LIVE_CLIENT_VERSION = 'story-client-v5'
DIALOGUE_CLIENT_VERSION = 'story-client-v6'
INVESTIGATION_CLIENT_VERSION = 'story-client-v7'
DILEMMA_CLIENT_VERSION = 'story-client-v8'
ADAPTIVE_DIALOGUE_CLIENT_VERSION = 'story-client-v9'
FOLLOWUP_DIALOGUE_CLIENT_VERSION = 'story-client-v10'
DIRECT_DIALOGUE_CLIENT_VERSION = 'story-client-v11'
ACTIVITY2_REQUIRED_CHAT_CLIENT_VERSION = 'story-client-v12'
SCRIPTED_DIALOGUE_CLIENT_VERSION = 'story-client-v13'
DIRECT_DIALOGUE_CLIENTS = (DIRECT_DIALOGUE_CLIENT_VERSION, ACTIVITY2_REQUIRED_CHAT_CLIENT_VERSION, SCRIPTED_DIALOGUE_CLIENT_VERSION)
ADAPTIVE_DIALOGUE_CLIENTS = (ADAPTIVE_DIALOGUE_CLIENT_VERSION, FOLLOWUP_DIALOGUE_CLIENT_VERSION, *DIRECT_DIALOGUE_CLIENTS)
DIALOGUE_CLIENTS = (DIALOGUE_CLIENT_VERSION, INVESTIGATION_CLIENT_VERSION, DILEMMA_CLIENT_VERSION,
                    *ADAPTIVE_DIALOGUE_CLIENTS)


def requires_ai_exchange(activity_id, client_version=None, approved=False):
    """Keep the original exchange requirements when interpreting older records."""
    if approved:
        return True
    if client_version in (ACTIVITY2_REQUIRED_CHAT_CLIENT_VERSION, SCRIPTED_DIALOGUE_CLIENT_VERSION):
        return int(activity_id) == 2
    if client_version in (LIVE_CLIENT_VERSION, *DIALOGUE_CLIENTS):
        return False
    return int(activity_id) == 1 or client_version in (GUIDED_CLIENT_VERSION, REQUIRED_LIVE_CLIENT_VERSION)


def utc_now():
    return datetime.now(timezone.utc).isoformat(timespec='seconds')


def new_id(prefix):
    return f'{prefix}_{uuid.uuid4().hex}'


def json_text(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'), sort_keys=True)


def _evidence(activity, role=None):
    turns = activity.get('turns', [])
    return [turn.get('turn_id') for turn in turns if turn.get('turn_id') and (role is None or turn.get('role') == role)]


def _answer_text(value):
    return value.get('answer', '') if isinstance(value, dict) else str(value or '')


def _words(value):
    return re.findall(r"[a-z0-9]+(?:'[a-z0-9]+)?", str(value or '').lower())


def activity_observation(activity, ai_use_required=None):
    """Create descriptive AI-use fields from saved events, never an authorship finding."""
    turns = activity.get('turns', [])
    prompts = [turn for turn in turns if turn.get('role') in ('user', 'student') and str(turn.get('content', '')).strip()]
    responses = [turn for turn in turns if turn.get('role') in ('assistant', 'ai') and str(turn.get('content', '')).strip()]
    real_responses = [turn for turn in responses if not turn.get('simulated')]
    scripted_responses = [turn for turn in responses if turn.get('simulated')]
    followups = [turn for turn in prompts if turn.get('follow_up_to_turn_id')]
    decisions = activity.get('decisions', [])
    initial = next((item for item in decisions if item.get('decision_type') == 'initial_approach'), None)
    initial_id = str((initial or {}).get('selected_option_id') or '')
    observed_use = bool(prompts)
    if ai_use_required is None:
        ai_use_required = requires_ai_exchange(activity.get('id', 0))

    if initial_id == 'independent_work':
        path = 'initial_independent_then_chatbot' if observed_use else 'initial_independent_no_chatbot'
    elif initial_id == 'ai_assistance':
        path = 'initial_ai_then_chatbot' if observed_use else 'initial_ai_selected_no_saved_prompt'
    elif initial_id:
        path = 'chatbot_used_after_selected_action' if observed_use else 'selected_action_no_chatbot'
    else:
        path = 'initial_choice_not_captured_then_chatbot' if observed_use else 'initial_choice_not_captured_no_chatbot'

    if ai_use_required and prompts and responses:
        requirement = 'met'
    elif ai_use_required and prompts:
        requirement = 'prompt_recorded_response_missing'
    elif ai_use_required:
        requirement = 'not_met'
    elif prompts and responses:
        requirement = 'optional_used'
    elif prompts:
        requirement = 'optional_prompt_recorded_response_missing'
    else:
        requirement = 'not_required_not_used'

    if real_responses and scripted_responses:
        response_source = 'mixed_real_and_scripted'
    elif real_responses:
        response_sources = {'real_openai' if turn.get('model', '').startswith('gpt-') else 'historical_live_provider'
                            for turn in real_responses}
        response_source = response_sources.pop() if len(response_sources) == 1 else 'mixed_live_providers'
    elif scripted_responses:
        response_source = 'scripted_demo'
    else:
        response_source = 'no_saved_response'

    selected_options = [{
        'sequence': index,
        'decision_type': item.get('decision_type', ''),
        'selected_option_id': item.get('selected_option_id', ''),
        'selected_option_label': item.get('selected_option_label', '')
    } for index, item in enumerate(decisions, 1) if item.get('observed_action', 'selected_option') == 'selected_option']

    reflections = activity.get('reflections', [])
    output_use_reflection = _answer_text(reflections[1]) if len(reflections) >= 2 else ''
    task = activity.get('task_response', {})
    task_text = task.get('text', '') if isinstance(task, dict) else str(task or '')
    task_words = _words(task_text)
    response_word_sets = []
    response_words = []
    for response in responses:
        words = _words(response.get('content', ''))
        response_words.append(words)
        response_word_sets.append({tuple(words[index:index + 5]) for index in range(max(0, len(words) - 4))})
    ai_five_word_phrases = set().union(*response_word_sets) if response_word_sets else set()
    task_five_word_phrases = [tuple(task_words[index:index + 5]) for index in range(max(0, len(task_words) - 4))]
    shared_count = sum(phrase in ai_five_word_phrases for phrase in task_five_word_phrases)
    total_count = len(task_five_word_phrases)
    overlap_percent = round(shared_count * 100 / total_count, 2) if responses and total_count else None
    longest = max((SequenceMatcher(None, task_words, words, autojunk=False).find_longest_match().size for words in response_words), default=0)
    limitation = 'This is descriptive verbatim phrase overlap only; it is not proof of copying, AI authorship, understanding, reliance, or misconduct.'
    if not responses:
        overlap_summary = f'Not calculated because no saved AI response was available. {limitation}'
    elif total_count == 0:
        overlap_summary = f'Not calculated because the submitted fictional response contains fewer than five words. {limitation}'
    else:
        overlap_summary = (
            f'{shared_count} of {total_count} submitted-response five-word sequences also appear verbatim in saved AI responses '
            f'({overlap_percent:.2f}%). The longest shared contiguous sequence contains {longest} word(s). {limitation}'
        )

    return {
        'ai_use_required': 1 if ai_use_required else 0,
        'observed_chatbot_use': 1 if observed_use else 0,
        'final_ai_use_status': 'chatbot_used' if observed_use else 'no_observed_chatbot_use',
        'ai_use_requirement_status': requirement,
        'ai_use_path': path,
        'initial_approach_option_id': initial_id or None,
        'initial_approach_option_label': (initial or {}).get('selected_option_label') or None,
        'student_prompt_count': len(prompts),
        'ai_response_count': len(responses),
        'follow_up_prompt_count': len(followups),
        'ai_response_source': response_source,
        'selected_options_json': json_text(selected_options),
        'self_reported_output_use': output_use_reflection or None,
        'assignment_phrase_overlap_percent': overlap_percent,
        'shared_5_word_phrase_count': shared_count,
        'assignment_5_word_phrase_count': total_count,
        'longest_shared_phrase_words': longest,
        'assignment_overlap_summary': overlap_summary,
        'observation_method': OBSERVATION_METHOD,
        'observation_review_status': 'pending_researcher_review'
    }


def provisional_codes(activity):
    """Return cautious, evidence-linked suggestions; never scores or findings."""
    prompts = [turn for turn in activity.get('turns', []) if turn.get('role') in ('user', 'student')]
    prompt_text = ' '.join(str(turn.get('content', '')) for turn in prompts).lower()
    prompt_evidence = [turn.get('turn_id') for turn in prompts if turn.get('turn_id')]
    decisions = activity.get('decisions', [])
    decision_evidence = [item.get('decision_id') for item in decisions if item.get('decision_id')]
    reflection_answers = activity.get('reflections', [])
    reflection_evidence = [f"{activity.get('conversation_id')}-R{i}" for i in range(1, len(reflection_answers) + 1)]

    functions = []
    keyword_groups = {
        'clarification': ('clarify', 'what does', 'meaning'),
        'brainstorming': ('brainstorm', 'ideas', 'suggest topics'),
        'explanation': ('explain', 'understand', 'why', 'how does'),
        'planning': ('plan', 'outline', 'structure'),
        'drafting': ('draft', 'write', 'answer', 'paragraph'),
        'editing': ('edit', 'rewrite', 'improve', 'rephrase'),
        'coding_support': ('code', 'program', 'debug'),
        'citation_checking': ('citation', 'reference', 'source', 'verify'),
        'feedback': ('feedback', 'review', 'critique')
    }
    for value, words in keyword_groups.items():
        if any(word in prompt_text for word in words):
            functions.append(value)
    if not functions:
        functions = ['other']

    if any(word in prompt_text for word in ('understand', 'explain', 'learn', 'clarify')):
        intent = 'learning_support'
    elif any(word in prompt_text for word in ('verify', 'check', 'source', 'reference')):
        intent = 'verification'
    elif any(word in prompt_text for word in ('write the final', 'complete answer', 'entire answer', 'submission-ready')):
        intent = 'output_generation'
    elif any(word in prompt_text for word in ('improve', 'edit', 'rewrite', 'rephrase')):
        intent = 'improvement'
    else:
        intent = 'other'

    prompt_count = len(prompts)
    if prompt_count <= 1:
        interaction = 'single_prompt'
    elif any(turn.get('follow_up_to_turn_id') for turn in prompts[1:]):
        interaction = 'follow_up_questioning'
    else:
        interaction = 'iterative_refinement'

    selected_actions = {item.get('selected_option_id', '') for item in decisions}
    verification = 'unclear'
    verification_note = 'A selected verification-related option records an intended action, not proof that checking occurred.'
    if not selected_actions.intersection({'revise_verify', 'check_first', 'check_information', 'references'}):
        verification_note = 'No explicit completed verification action is evidenced in the captured fields.'

    disclosure = 'unclear'
    disclosure_evidence = reflection_evidence[2:3]
    if len(reflection_answers) >= 3:
        answer = str(reflection_answers[2]).lower()
        if any(phrase in answer for phrase in ('would disclose', 'i would acknowledge', 'yes,', 'yes ')) and 'would not' not in answer:
            disclosure = 'would_disclose'
        elif any(phrase in answer for phrase in ('would not disclose', 'wouldn\'t disclose', 'not disclose', 'no,')):
            disclosure = 'would_not_disclose'
        elif any(phrase in answer for phrase in ('unsure', 'not sure', 'depends')):
            disclosure = 'unsure'

    risk_indicators = []
    if any(phrase in prompt_text for phrase in ('write the final', 'complete answer', 'entire answer', 'submission-ready')):
        risk_indicators.append('task_substitution')
    if activity.get('id') == 2 and not selected_actions.intersection({'check_first', 'check_information', 'references'}):
        risk_indicators.append('lack_of_verification')
    if not risk_indicators:
        risk_indicators = ['none_observed']

    responsible_indicators = []
    if intent == 'learning_support':
        responsible_indicators.append('learning_oriented_prompting')
    if selected_actions.intersection({'revise_verify', 'check_first', 'check_information', 'references'}):
        responsible_indicators.append('verification_intent')
    if disclosure == 'would_disclose':
        responsible_indicators.append('acknowledgement_disclosure')
    if any(value in functions for value in ('clarification', 'explanation', 'feedback')):
        responsible_indicators.append('feedback_or_clarification')
    if not responsible_indicators:
        responsible_indicators = ['none_observed']

    rows = [
        ('task_function', '|'.join(functions), prompt_evidence, 'rule_keywords_v1', 'moderate', 'Keyword categories describe prompt wording only.'),
        ('student_intent', intent, prompt_evidence, 'rule_keywords_v1', 'low', 'Intent is provisional and may not match the participant’s internal purpose.'),
        ('interaction_pattern', interaction, prompt_evidence, 'sequence_rule_v1', 'high', 'Based only on recorded turn structure.'),
        ('reliance_level', 'unclear', prompt_evidence + decision_evidence, 'conservative_rule_v1', 'low', 'Reliance cannot be established from similarity or a button choice.'),
        ('verification_behaviour', verification, decision_evidence, 'conservative_rule_v1', 'low', verification_note),
        ('disclosure_reasoning', disclosure, disclosure_evidence, 'reflection_keyword_v1', 'low', 'Derived from self-reported reflection and requires human interpretation.'),
        ('academic_integrity_risk', 'unclear', reflection_evidence[3:4], 'conservative_rule_v1', 'low', 'No misconduct or risk level is inferred automatically.'),
        ('risk_indicators', '|'.join(risk_indicators), prompt_evidence + decision_evidence, 'observable_indicator_v1', 'low', 'Indicators are review prompts, not findings.'),
        ('responsible_use_indicators', '|'.join(dict.fromkeys(responsible_indicators)), prompt_evidence + decision_evidence + disclosure_evidence, 'observable_indicator_v1', 'low', 'Indicators are provisional and not a score.')
    ]
    return rows


class ResearchStore:
    def __init__(self, db_path, migration_path, mode='demo'):
        self.db_path = Path(db_path)
        self.migration_path = Path(migration_path)
        self.mode = mode
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self.initialize()

    @contextmanager
    def connect(self):
        connection = sqlite3.connect(self.db_path, timeout=20)
        connection.row_factory = sqlite3.Row
        connection.execute('PRAGMA foreign_keys = ON')
        connection.execute('PRAGMA journal_mode = WAL')
        try:
            yield connection
            connection.commit()
        except Exception:
            connection.rollback()
            raise
        finally:
            connection.close()

    def initialize(self):
        with self.connect() as connection:
            connection.execute('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)')
            for path in sorted(self.migration_path.parent.glob('*.sql')):
                try:
                    version = int(path.name.split('_', 1)[0])
                except ValueError:
                    continue
                if connection.execute('SELECT 1 FROM schema_migrations WHERE version=?', (version,)).fetchone():
                    continue
                connection.executescript(path.read_text(encoding='utf-8'))
                connection.execute('INSERT INTO schema_migrations(version,applied_at) VALUES(?,?)', (version, utc_now()))

    def submit(self, payload, analysis_enabled=False, *, existing_only=False):
        session_code = payload['session_code']
        now = utc_now()
        activities = payload.get('activities', [])
        complete = len(activities) == 2 and all(item.get('completion_status', 'complete') == 'complete' for item in activities)
        total_redactions = sum(int(item.get('redaction_count', 0)) for item in activities)
        raw = json_text(payload)
        digest = hashlib.sha256(raw.encode('utf-8')).hexdigest()
        with self.connect() as connection:
            if connection.execute('SELECT 1 FROM sessions WHERE session_code=?', (session_code,)).fetchone():
                return {'duplicate': True, 'session_code': session_code}
            if existing_only:
                raise ValueError('A complete live AI exchange is required for Activity 2.')
            connection.execute(
                'INSERT INTO sessions VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
                (session_code, 'consented', 'complete' if complete else 'incomplete', self.mode,
                 1 if self.mode == 'demo' else 0, payload.get('protocol_version', 'component2-unknown'),
                 payload.get('client_version', 'unknown'), len(activities), 'pending', 'pending_review', now, now if complete else None)
            )
            connection.execute('INSERT INTO raw_submissions VALUES(?,?,?,?,?,?)',
                               (new_id('RAW'), session_code, raw, total_redactions, now, digest))
            for activity in activities:
                ai_required = requires_ai_exchange(activity['id'], payload.get('client_version'), approved=self.mode == 'approved')
                self._insert_activity(connection, session_code, activity, now, analysis_enabled, ai_required)
            self._insert_session_quality(connection, session_code, activities, complete, total_redactions, now)
        return {'duplicate': False, 'session_code': session_code}

    def _insert_activity(self, connection, session_code, activity, now, analysis_enabled, ai_required):
        activity_id = int(activity['id'])
        conversation_id = activity['conversation_id']
        turns = activity.get('turns', [])
        prompt_count = sum(1 for turn in turns if turn.get('role') in ('user', 'student'))
        real_count = sum(1 for turn in turns if turn.get('role') in ('assistant', 'ai') and not turn.get('simulated'))
        simulated_count = sum(1 for turn in turns if turn.get('role') in ('assistant', 'ai') and turn.get('simulated'))
        connection.execute(
            'INSERT INTO activities VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
            (f'{session_code}-A{activity_id}', session_code, activity_id, activity['scenario'], activity.get('tool', ''),
             conversation_id, activity.get('completion_status', 'complete'), prompt_count, real_count, simulated_count,
             1 if activity.get('selfcheck') else 0, now)
        )

        for sequence, decision in enumerate(activity.get('decisions', []), 1):
            connection.execute(
                'INSERT INTO decisions VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
                (decision.get('decision_id') or new_id('D'), session_code, activity_id, sequence,
                 decision.get('decision_type', 'other'), decision.get('scenario_context', ''),
                 json_text(decision.get('options_presented', [])), decision.get('selected_option_id', ''),
                 decision.get('selected_option_label', ''), decision.get('observed_action', 'selected_option'),
                 1 if decision.get('self_reported') else 0, decision.get('source_turn_id'))
            )

        for turn in activity.get('dialogue_turns', []):
            connection.execute(
                'INSERT INTO activity_dialogue VALUES(?,?,?,?,?,?,?,?,?,?,?,?)',
                (turn['turn_id'], session_code, activity_id, turn['conversation_id'], turn['turn_number'],
                 turn['follow_up_to_turn_id'], turn['role'], turn['content'], turn['model_name'],
                 turn['response_source'], turn['dialogue_stage'], turn['redaction_count'])
            )

        pair_number = 0
        last_student_turn = None
        for index, turn in enumerate(turns, 1):
            role = 'student' if turn.get('role') in ('user', 'student') else 'ai'
            if role == 'student':
                pair_number += 1
                last_student_turn = turn.get('turn_id') or f'{conversation_id}-T{index}'
            turn_id = turn.get('turn_id') or f'{conversation_id}-T{index}'
            connection.execute(
                'INSERT INTO ai_turns(turn_id,session_code,activity_id,conversation_id,turn_number,pair_number,follow_up_to_turn_id,role,content,model_name,simulated,redaction_applied,redaction_count,created_at,document_context) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
                (turn_id, session_code, activity_id, conversation_id, index, pair_number or None,
                 turn.get('follow_up_to_turn_id'), role, turn.get('content', ''), turn.get('model', ''),
                 1 if turn.get('simulated') else 0, 1 if turn.get('redaction_count', 0) else 0,
                 int(turn.get('redaction_count', 0)), turn.get('created_at') or now, turn.get('document_context', ''))
            )

        output_decision = next((item for item in reversed(activity.get('decisions', [])) if item.get('decision_type') == 'output_handling'), None)
        action_id = output_decision.get('selected_option_id') if output_decision else None
        action_label = output_decision.get('selected_option_label') if output_decision else None
        editing = 'unclear'
        verification = 'unclear'
        disclosure = 'not_asked'
        if action_id in ('revise_verify', 'adapt_disclose'):
            editing = 'selected_revision_action'
        elif action_id in ('set_aside', 'leave_out'):
            editing = 'selected_rejection_action'
        elif action_id == 'use_ideas':
            editing = 'selected_selective_use'
        if action_id in ('revise_verify', 'check_first'):
            verification = 'selected_verification_action'
        if action_id == 'adapt_disclose':
            disclosure = 'selected_consider_disclosure'
        task = activity.get('task_response', {})
        task_text = task.get('text', '') if isinstance(task, dict) else str(task or '')
        task_redactions = int(task.get('redaction_count', 0)) if isinstance(task, dict) else 0
        connection.execute(
            'INSERT INTO task_responses VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
            (new_id('TR'), session_code, activity_id, activity['scenario'], task_text, action_id, action_label,
             editing, verification, disclosure, 1 if task_redactions else 0, task_redactions, now)
        )

        for number, reflection in enumerate(activity.get('reflections', [])[:4], 1):
            answer = reflection.get('answer', '') if isinstance(reflection, dict) else str(reflection)
            count = int(reflection.get('redaction_count', 0)) if isinstance(reflection, dict) else 0
            connection.execute(
                'INSERT INTO reflections VALUES(?,?,?,?,?,?,?,?,?)',
                (f'{conversation_id}-R{number}', session_code, activity_id, number, REFLECTION_QUESTIONS[number - 1], answer,
                 1 if count else 0, count, now)
            )

        if simulated_count:
            summary_status = 'not_eligible_simulated'
        elif analysis_enabled:
            summary_status = 'pending'
        else:
            summary_status = 'pending_approval'
        summary_record = {
            'summary_id': new_id('SUM'), 'session_code': session_code, 'activity_id': activity_id,
            'generation_status': summary_status, 'ai_generated': 1, 'human_review_status': 'pending',
            'evidence_turn_ids_json': json_text(_evidence(activity)), **activity_observation(activity, ai_required)
        }
        summary_columns = list(summary_record)
        connection.execute(
            f"INSERT INTO ai_summaries({','.join(summary_columns)}) VALUES({','.join('?' for _ in summary_columns)})",
            tuple(summary_record[column] for column in summary_columns)
        )

        for category, value, evidence, method, confidence, note in provisional_codes(activity):
            connection.execute(
                'INSERT INTO research_coding VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)',
                (new_id('CODE'), session_code, activity_id, category, value, json_text(evidence),
                 f'{method};{CODING_VERSION}', confidence, note, 'pending', None, None, now)
            )
        self._insert_activity_quality(connection, session_code, activity, simulated_count, now, ai_required)

    def _insert_activity_quality(self, connection, session_code, activity, simulated_count, now, ai_use_required):
        activity_id = int(activity['id'])
        issues = []
        turns = activity.get('turns', [])
        if simulated_count:
            issues.append(('simulated_ai', 'warning', 'Contains scripted demo AI output; excluded from real-interaction aggregates.'))
        if ai_use_required and not any(turn.get('role') in ('user', 'student') for turn in turns):
            issues.append(('missing_student_prompt', 'critical', 'No student prompt was recorded.'))
        if ai_use_required and not any(turn.get('role') in ('assistant', 'ai') for turn in turns):
            issues.append(('missing_ai_response', 'critical', 'No AI response was recorded.'))
        if not ai_use_required and any(turn.get('role') in ('user', 'student') for turn in turns) and not any(turn.get('role') in ('assistant', 'ai') for turn in turns):
            issues.append(('missing_ai_response', 'warning', 'An optional student prompt was recorded without an AI response.'))
        if not str((activity.get('task_response') or {}).get('text', '') if isinstance(activity.get('task_response'), dict) else activity.get('task_response', '')).strip():
            issues.append(('missing_task_response', 'critical', 'The fictional task response is missing.'))
        if len(activity.get('reflections', [])) != 4:
            issues.append(('missing_reflections', 'critical', 'Exactly four protocol reflections are required.'))
        if any(turn['response_source'] == 'unavailable' for turn in activity.get('dialogue_turns', [])):
            issues.append(('dialogue_reply_unavailable', 'warning', 'A live scenario-dialogue reply was unavailable. The participant answer remains recorded.'))
        redactions = sum(int(turn.get('redaction_count', 0)) for turn in turns)
        if redactions:
            issues.append(('identifier_redaction', 'warning', f'{redactions} identifier-like value(s) were redacted from AI turns.'))
        for code, severity, description in issues:
            connection.execute('INSERT INTO data_quality VALUES(?,?,?,?,?,?,?,?,?)',
                               (new_id('DQ'), session_code, activity_id, code, severity, description, 1, 'open', now))

    def _insert_session_quality(self, connection, session_code, activities, complete, redactions, now):
        if not complete:
            connection.execute('INSERT INTO data_quality VALUES(?,?,?,?,?,?,?,?,?)',
                               (new_id('DQ'), session_code, None, 'incomplete_session', 'critical', 'Session is incomplete.', 1, 'open', now))
        if redactions:
            connection.execute('INSERT INTO data_quality VALUES(?,?,?,?,?,?,?,?,?)',
                               (new_id('DQ'), session_code, None, 'privacy_redaction', 'warning', f'{redactions} identifier-like value(s) were redacted.', 1, 'open', now))

    def overview(self):
        with self.connect() as connection:
            scalar = lambda sql, params=(): connection.execute(sql, params).fetchone()[0]
            total = scalar('SELECT COUNT(*) FROM sessions')
            complete = scalar("SELECT COUNT(*) FROM sessions WHERE completion_status='complete'")
            incomplete = scalar("SELECT COUNT(*) FROM sessions WHERE completion_status!='complete'")
            activities = scalar('SELECT COUNT(*) FROM activities')
            real_interactions = scalar('SELECT COUNT(*) FROM ai_turns WHERE role=\'ai\' AND simulated=0')
            simulated = scalar('SELECT COUNT(*) FROM ai_turns WHERE role=\'ai\' AND simulated=1')
            prompts = scalar("SELECT COUNT(*) FROM ai_turns WHERE role='student'")
            followups = scalar("SELECT COUNT(*) FROM ai_turns WHERE role='student' AND follow_up_to_turn_id IS NOT NULL")
            observed_chatbot = scalar("SELECT COUNT(*) FROM ai_summaries WHERE final_ai_use_status='chatbot_used'")
            independent_then_chatbot = scalar("SELECT COUNT(*) FROM ai_summaries WHERE ai_use_path='initial_independent_then_chatbot'")
            ai_requirement_not_met = scalar("SELECT COUNT(*) FROM ai_summaries WHERE ai_use_required=1 AND ai_use_requirement_status<>'met'")
            verification_actions = scalar("SELECT COUNT(*) FROM decisions WHERE selected_option_id IN ('revise_verify','check_first','check_information','references')")
            handling_reflections = scalar("SELECT COUNT(*) FROM reflections WHERE question_number=2 AND TRIM(answer_text)<>''")
            review_required = scalar("SELECT COUNT(DISTINCT session_code) FROM data_quality WHERE requires_manual_review=1 AND resolution_status='open'")
            pending_codes = scalar("SELECT COUNT(*) FROM research_coding WHERE human_review_status='pending'")
            function_rows = connection.execute("SELECT suggested_value,COUNT(*) count FROM research_coding WHERE category='task_function' GROUP BY suggested_value ORDER BY count DESC").fetchall()
            decision_rows = connection.execute('SELECT selected_option_id,COUNT(*) count FROM decisions GROUP BY selected_option_id ORDER BY count DESC').fetchall()
            disclosure_rows = connection.execute("SELECT suggested_value,COUNT(*) count FROM research_coding WHERE category='disclosure_reasoning' GROUP BY suggested_value ORDER BY count DESC").fetchall()
            return {
                'sessions': {'total': total, 'complete': complete, 'incomplete': incomplete},
                'activities': activities,
                'real_ai_responses': real_interactions,
                'scripted_ai_responses': simulated,
                'average_prompts_per_activity': round(prompts / activities, 2) if activities else 0,
                'follow_up_prompt_frequency': round(followups / prompts, 3) if prompts else 0,
                'activities_with_observed_chatbot_use': observed_chatbot,
                'initial_independent_then_chatbot': independent_then_chatbot,
                'ai_use_requirement_not_met': ai_requirement_not_met,
                'observed_verification_actions': verification_actions,
                'self_reported_output_handling_responses': handling_reflections,
                'records_requiring_review': review_required,
                'pending_code_reviews': pending_codes,
                'task_functions': [dict(row) for row in function_rows],
                'decision_patterns': [dict(row) for row in decision_rows],
                'disclosure_intentions': [dict(row) for row in disclosure_rows],
                'aggregate_scope': 'Scripted AI responses are identified and excluded from real-AI counts.'
            }

    def list_sessions(self, limit=100):
        with self.connect() as connection:
            rows = connection.execute(
                """SELECT s.*, COUNT(DISTINCT q.quality_id) open_quality_issues,
                   COUNT(DISTINCT CASE WHEN c.human_review_status='pending' THEN c.coding_id END) pending_codes
                   FROM sessions s
                   LEFT JOIN data_quality q ON q.session_code=s.session_code AND q.resolution_status='open'
                   LEFT JOIN research_coding c ON c.session_code=s.session_code
                   GROUP BY s.session_code ORDER BY s.created_at DESC LIMIT ?""", (int(limit),)
            ).fetchall()
            return [dict(row) for row in rows]

    def session_detail(self, session_code):
        with self.connect() as connection:
            session = connection.execute('SELECT * FROM sessions WHERE session_code=?', (session_code,)).fetchone()
            if not session:
                return None
            result = {'session': dict(session)}
            for key, table, order in (
                ('activities', 'activities', 'activity_id'), ('decisions', 'decisions', 'activity_id,decision_sequence'),
                ('dialogue_turns', 'activity_dialogue', 'activity_id,turn_number'),
                ('turns', 'ai_turns', 'activity_id,turn_number'), ('task_responses', 'task_responses', 'activity_id'),
                ('reflections', 'reflections', 'activity_id,question_number'), ('summaries', 'ai_summaries', 'activity_id'),
                ('coding', 'research_coding', 'activity_id,category'), ('quality', 'data_quality', 'activity_id,created_at')):
                rows = connection.execute(f'SELECT * FROM {table} WHERE session_code=? ORDER BY {order}', (session_code,)).fetchall()
                result[key] = [dict(row) for row in rows]
            return result

    def review_code(self, coding_id, status, reviewed_value, note):
        if status not in ('accepted', 'edited', 'rejected'):
            raise ValueError('Invalid review status.')
        with self.connect() as connection:
            row = connection.execute('SELECT * FROM research_coding WHERE coding_id=?', (coding_id,)).fetchone()
            if not row:
                raise KeyError('Coding record not found.')
            new_value = reviewed_value if status == 'edited' else row['suggested_value'] if status == 'accepted' else None
            connection.execute('UPDATE research_coding SET human_review_status=?,reviewed_value=?,reviewer_note=?,updated_at=? WHERE coding_id=?',
                               (status, new_value, note, utc_now(), coding_id))
            connection.execute('INSERT INTO review_audit VALUES(?,?,?,?,?,?,?,?)',
                               (new_id('AUD'), 'research_coding', coding_id, status, row['reviewed_value'], new_value, note, utc_now()))
            return {'coding_id': coding_id, 'status': status, 'reviewed_value': new_value}

    def review_session(self, session_code, privacy_status, exclusion_status, note=''):
        if privacy_status not in ('pending', 'approved', 'changes_required', 'rejected'):
            raise ValueError('Invalid privacy status.')
        if exclusion_status not in ('pending_review', 'included', 'excluded', 'withdrawn'):
            raise ValueError('Invalid exclusion status.')
        with self.connect() as connection:
            row = connection.execute('SELECT privacy_review_status,exclusion_status FROM sessions WHERE session_code=?', (session_code,)).fetchone()
            if not row:
                raise KeyError('Session not found.')
            connection.execute('UPDATE sessions SET privacy_review_status=?,exclusion_status=? WHERE session_code=?',
                               (privacy_status, exclusion_status, session_code))
            connection.execute('INSERT INTO review_audit VALUES(?,?,?,?,?,?,?,?)',
                               (new_id('AUD'), 'session', session_code, 'session_review', json_text(dict(row)),
                                json_text({'privacy_review_status': privacy_status, 'exclusion_status': exclusion_status}), note, utc_now()))
            return {'session_code': session_code, 'privacy_review_status': privacy_status, 'exclusion_status': exclusion_status}

    def pending_analysis(self, session_code=None, activity_id=None, limit=4):
        if self.mode != 'demo':
            return []
        conditions = [
            "s.generation_status <> 'not_eligible_simulated'",
            "s.evidence_summary_json IS NULL AND s.human_review_status='pending'",
            "a.completion_status='complete' AND a.simulated_ai_turn_count=0",
            "n.mode='demo' AND n.synthetic=1 AND n.consent_status='consented'",
            "n.privacy_review_status NOT IN ('rejected','changes_required')",
            "n.exclusion_status NOT IN ('excluded','withdrawn')",
        ]
        params = []
        if session_code:
            conditions.append('s.session_code=?'); params.append(session_code)
        if activity_id:
            conditions.append('s.activity_id=?'); params.append(int(activity_id))
        sql = ('SELECT s.session_code, s.activity_id FROM ai_summaries s '
               'JOIN sessions n ON n.session_code=s.session_code '
               'JOIN activities a ON a.session_code=s.session_code AND a.activity_id=s.activity_id WHERE '
               + ' AND '.join(conditions) + ' ORDER BY n.created_at,s.session_code,s.activity_id LIMIT ?')
        with self.connect() as connection:
            return [dict(row) for row in connection.execute(sql, [*params, limit]).fetchall()]

    def analysis_input(self, session_code, activity_id):
        detail = self.session_detail(session_code)
        if not detail or self.mode != 'demo':
            return None
        session = detail['session']
        if (session['mode'] != 'demo' or not session['synthetic'] or session['consent_status'] != 'consented'
                or session['privacy_review_status'] in ('rejected', 'changes_required')
                or session['exclusion_status'] in ('excluded', 'withdrawn')):
            return None
        activity_id = int(activity_id)

        def rows(key):
            return [row for row in detail[key] if row['activity_id'] == activity_id]

        activity = next(iter(rows('activities')), None)
        if not activity or activity['completion_status'] != 'complete' or activity['simulated_ai_turn_count']:
            return None
        text_fields = {'content', 'document_context', 'scenario_context', 'selected_option_label',
                       'options_presented_json', 'response_text', 'question_text', 'answer_text'}

        def fields(row, names):
            return {name: redact_text(row[name], len(row[name]))[0] if name in text_fields and row[name] is not None
                    else row[name] for name in names.split()}

        task = next(iter(rows('task_responses')), None)
        return {
            'activity': fields(activity, 'activity_pk activity_id scenario_version completion_status'),
            'decisions': [fields(row, 'decision_id decision_sequence decision_type scenario_context options_presented_json '
                                     'selected_option_id selected_option_label observed_action self_reported source_turn_id')
                          for row in rows('decisions')],
            'turns': [fields(row, 'turn_id turn_number pair_number follow_up_to_turn_id role content document_context')
                      for row in rows('turns')],
            'dialogue_turns': [fields(row, 'turn_id turn_number follow_up_to_turn_id role content dialogue_stage response_source')
                              for row in rows('dialogue_turns')],
            'task_response': fields(task, 'response_id response_text') if task else None,
            'reflections': [fields(row, 'reflection_id question_number question_text answer_text') for row in rows('reflections')],
        }

    def save_summary(self, session_code, activity_id, result, model_name):
        with self.connect() as connection:
            cursor = connection.execute(
                """UPDATE ai_summaries SET evidence_summary_json=?,evidence_model_name=?,evidence_generated_at=?,
                generation_status='generated',analysis_note=NULL
                WHERE session_code=? AND activity_id=? AND evidence_summary_json IS NULL AND human_review_status='pending'
                AND EXISTS (SELECT 1 FROM sessions n WHERE n.session_code=ai_summaries.session_code
                    AND n.mode='demo' AND n.synthetic=1 AND n.consent_status='consented'
                    AND n.privacy_review_status NOT IN ('rejected','changes_required')
                    AND n.exclusion_status NOT IN ('excluded','withdrawn'))""",
                (json_text(result), model_name, utc_now(), session_code, int(activity_id))
            )
            return cursor.rowcount == 1

    def mark_summary(self, session_code, activity_id, status, note=None):
        with self.connect() as connection:
            connection.execute('UPDATE ai_summaries SET generation_status=?,analysis_note=? WHERE session_code=? AND activity_id=? '
                               'AND evidence_summary_json IS NULL AND human_review_status=\'pending\'',
                               (status, note, session_code, int(activity_id)))

    def review_summary(self, summary_id, status, edited_summary, note=''):
        if status not in ('approved', 'edited', 'rejected'):
            raise ValueError('Invalid summary review status.')
        note = redact_text(note, 2000)[0].strip()
        with self.connect() as connection:
            connection.execute('BEGIN IMMEDIATE')
            row = connection.execute('SELECT * FROM ai_summaries WHERE summary_id=?', (summary_id,)).fetchone()
            if not row or not row['evidence_summary_json']:
                raise ValueError('An evidence-based summary is required before review.')
            reviewed = row['evidence_summary_json'] if status == 'approved' else None
            if status == 'edited':
                record = self.analysis_input(row['session_code'], row['activity_id'])
                if record is None:
                    raise ValueError('This activity is unavailable for summary editing.')
                reviewed = json_text(validate_summary(edited_summary, evidence_by_section(record)))
            now = utc_now()
            connection.execute(
                'UPDATE ai_summaries SET human_review_status=?,reviewed_summary_json=?,reviewer_note=?,summary_reviewed_at=? WHERE summary_id=?',
                (status, reviewed, note, now, summary_id)
            )
            before = {'status': row['human_review_status'], 'summary': json.loads(row['reviewed_summary_json'] or 'null')}
            after = {'status': status, 'summary': json.loads(reviewed or 'null')}
            connection.execute('INSERT INTO review_audit VALUES(?,?,?,?,?,?,?,?)',
                               (new_id('AUD'), 'ai_summary', summary_id, status, json_text(before), json_text(after), note, now))
            return {'summary_id': summary_id, 'status': status, 'session_code': row['session_code']}

    def export_dataset(self, approved_only=False):
        where = "WHERE privacy_review_status='approved' AND exclusion_status='included'" if approved_only else ''
        with self.connect() as connection:
            sessions = [dict(row) for row in connection.execute(f'SELECT * FROM sessions {where} ORDER BY created_at,session_code').fetchall()]
            session_codes = [row['session_code'] for row in sessions]
            if not session_codes:
                return {key: [] for key in ('sessions','activities','decisions','turns','dialogue_turns','task_responses','reflections','summaries','coding','quality')}
            placeholders = ','.join('?' for _ in session_codes)
            dataset = {'sessions': sessions}
            for key, table, order in (
                ('activities','activities','session_code,activity_id'), ('decisions','decisions','session_code,activity_id,decision_sequence'),
                ('dialogue_turns','activity_dialogue','session_code,activity_id,turn_number'),
                ('turns','ai_turns','session_code,activity_id,turn_number'), ('task_responses','task_responses','session_code,activity_id'),
                ('reflections','reflections','session_code,activity_id,question_number'), ('summaries','ai_summaries','session_code,activity_id'),
                ('coding','research_coding','session_code,activity_id,category'), ('quality','data_quality','session_code,activity_id,created_at')):
                dataset[key] = [dict(row) for row in connection.execute(
                    f'SELECT * FROM {table} WHERE session_code IN ({placeholders}) ORDER BY {order}', session_codes).fetchall()]
            return dataset

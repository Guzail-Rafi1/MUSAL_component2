"""Project the normalized Component 2 records into the linked two-tab Sheet."""

import re
from collections import Counter
from datetime import datetime

from research_timestamps import event_timestamp


ACTIVITY_COLUMNS = (
    'record_id', 'session_code', 'activity_id', 'scenario_version', 'protocol_version', 'client_version',
    'synthetic', 'consent_status', 'session_status', 'activity_status', 'privacy_selfcheck', 'privacy_review_status',
    'exclusion_status', 'submitted_at', 'final_response', 'final_word_count', 'prompt_count', 'ai_reply_count',
    'tool_switch_count', 'reflection_1', 'reflection_2', 'reflection_3', 'reflection_4',
)
ACTION_COLUMNS = (
    'record_id', 'session_code', 'activity_id', 'event_type', 'occurred_at', 'sequence', 'channel', 'role',
    'content', 'from_tool', 'to_tool', 'draft_word_count', 'draft_snapshot', 'related_record_id', 'decision_type',
    'scenario_context', 'options_presented_json', 'selected_option_id', 'observed_action', 'self_reported',
    'model_name', 'response_source', 'simulated', 'redaction_count', 'conversation_id', 'pair_number',
)
STUDY_SHEETS = ('Student Activity Records', 'AI Conversations & Actions')

# Field, researcher-facing heading, suggested character width. The original
# values used to derive labels stay at the far right for technical linking.
STUDENT_COLUMN = ('student_number', 'Student Number', 17)
ACTIVITY_COLUMN = ('activity', 'Activity', 14)
STUDY_LAYOUTS = {
    STUDY_SHEETS[0]: (
        STUDENT_COLUMN, ACTIVITY_COLUMN, ('date_time', 'Submitted (UTC)', 27),
        ('final_response', 'Final Written Answer', 58),
        ('reflection_1', 'Reflection 1 · Purpose of AI Use', 44),
        ('reflection_2', 'Reflection 2 · Handling AI Output', 44),
        ('reflection_3', 'Reflection 3 · Disclosure', 44),
        ('reflection_4', 'Reflection 4 · Integrity Risk', 44),
        ('activity_status', 'Activity Completion', 17), ('session_status', 'Session Completion', 17),
        ('final_word_count', 'Final Word Count', 14), ('prompt_count', 'AI Prompts Sent', 14),
        ('ai_reply_count', 'AI Replies Received', 16), ('tool_switch_count', 'Document ↔ AI Switches', 19),
        ('consent_status', 'Consent Status', 17), ('privacy_selfcheck', 'Privacy Check Completed', 19),
        ('privacy_review_status', 'Privacy Review Status', 17), ('exclusion_status', 'Research Inclusion Status', 19),
        ('synthetic', 'Synthetic Record', 17), ('scenario_version', 'Scenario Version', 16),
        ('protocol_version', 'Protocol Version', 29), ('client_version', 'Website Version', 29),
        ('record_id', 'Record ID', None), ('session_code', 'Session Code', None),
        ('activity_id', 'Activity ID', None), ('submitted_at', 'Original Submission Timestamp', None),
    ),
    STUDY_SHEETS[1]: (
        STUDENT_COLUMN, ACTIVITY_COLUMN, ('date_time', 'Date / Time (UTC)', 27), ('who', 'Who', 16),
        ('action_type', 'Action Type', 23), ('content', 'Message / Selected Option', 62),
        ('from_tool', 'From Tool', 16), ('to_tool', 'To Tool', 16),
        ('draft_word_count', 'Draft Word Count', 16), ('draft_snapshot', 'Draft Snapshot', 54),
        ('channel', 'Interaction Channel', 19), ('sequence', 'Sequence in Channel', 17),
        ('pair_number', 'Prompt–Reply Pair Number', 18), ('decision_type', 'Decision Type', 22),
        ('scenario_context', 'Decision Context', 50), ('options_presented_json', 'Options Presented', 50),
        ('observed_action', 'Recorded Behaviour', 23), ('self_reported', 'Self-Reported', 15),
        ('model_name', 'AI Model', 24), ('response_source', 'Reply Source', 18),
        ('simulated', 'Scripted Reply', 14), ('redaction_count', 'Identifier Redactions', 17),
        ('record_id', 'Record ID', None), ('session_code', 'Session Code', None),
        ('activity_id', 'Activity ID', None), ('conversation_id', 'Conversation ID', None),
        ('related_record_id', 'Related Record ID', None), ('selected_option_id', 'Selected Option ID', None),
        ('occurred_at', 'Original Event Timestamp', None), ('role', 'Original Speaker Role', None),
        ('event_type', 'Original Action Code', None),
    ),
}
STUDY_DATETIME_FORMAT = 'yyyy-mm-dd hh:mm:ss.000 "UTC"'
STUDY_ACTIVITY_COLORS = {'Activity 1': 'DDEBF7', 'Activity 2': 'EDE4FA'}

ACTION_LABELS = {
    'prompt': 'AI Prompt', 'response': 'AI Reply', 'scenario_dialogue': 'Maya Conversation',
    'student_choice': 'Decision', 'tool_switch': 'Tool Switch', 'writing_checkpoint': 'Writing Checkpoint',
    'before_ai': 'Draft Before AI Prompt', 'after_ai': 'Draft After AI Reply', 'final_submission': 'Final Submission',
}
SPEAKER_LABELS = {'student': 'Student', 'ai': 'AI Chatbot', 'character': 'Maya'}


def _activity_key(row):
    return row['session_code'], row['activity_id']


def _cells(item, columns):
    return ['' if item.get(column) is None else item[column] for column in columns]


def _word_count(text):
    return len(re.findall(r'\S+', text))


def _order_events(events):
    by_id = {row['record_id']: row for row in events}
    channels = {'workspace': 0, 'academic_ai': 1, 'scenario_dialogue': 2, 'decision': 3, 'document': 4}

    def sort_key(row):
        try:
            stamp = event_timestamp(row.get('occurred_at'))
        except ValueError:
            stamp = None  # Retain any legacy timestamp as recorded.
        source = by_id.get(row.get('related_record_id'))
        if source and row['event_type'] in ('before_ai', 'after_ai', 'student_choice'):
            # Resolve same-millisecond ties using the linked turn's sequence.
            channel, sequence = source['channel'], source['sequence']
            offset = -1 if row['event_type'] == 'before_ai' else 1
        else:
            channel, sequence, offset = row['channel'], row.get('sequence', 0), 0
        return (row['session_code'], stamp is None, stamp or '', row['activity_id'], channels[channel], sequence, offset)

    events.sort(key=sort_key)


def build_study_tables(dataset):
    """Retain the stable webhook columns so either server version can sync."""
    sessions = {row['session_code']: row for row in dataset.get('sessions', [])}
    responses = {_activity_key(row): row for row in dataset.get('task_responses', [])}
    reflections = {(*_activity_key(row), row['question_number']): row['answer_text'] for row in dataset.get('reflections', [])}
    workspace = dataset.get('workspace_actions', [])
    switches = Counter(_activity_key(row) for row in workspace if row['action_type'] == 'tool_switch')
    tracked = {_activity_key(row) for row in workspace}
    activity_rows, events = [], []

    for activity in dataset.get('activities', []):
        key = _activity_key(activity)
        session = sessions[key[0]]
        response = responses.get(key, {})
        text = response.get('response_text', '')
        record_id = ':'.join(map(str, key))
        activity_rows.append({
            **session, **activity, 'record_id': record_id, 'session_status': session['completion_status'],
            'activity_status': activity['completion_status'], 'final_response': text,
            'final_word_count': _word_count(text), 'ai_reply_count': activity['real_ai_turn_count'] + activity['simulated_ai_turn_count'],
            'tool_switch_count': switches[key] if key in tracked else None,
            **{f'reflection_{number}': reflections.get((*key, number)) for number in range(1, 5)},
        })
        if response and activity['completion_status'] == 'complete':
            events.append({
                **activity, 'record_id': record_id + ':final', 'event_type': 'final_submission',
                'occurred_at': response['submitted_at'], 'channel': 'document', 'draft_word_count': _word_count(text),
                'related_record_id': response['response_id'], 'redaction_count': response['redaction_count'],
            })

    for row in dataset.get('decisions', []):
        events.append({
            **row, 'record_id': row['decision_id'], 'event_type': 'student_choice', 'channel': 'decision',
            'sequence': row['decision_sequence'], 'role': 'student', 'content': row['selected_option_label'],
            'related_record_id': row.get('source_turn_id'),
        })
    for row in dataset.get('turns', []):
        events.append({
            **row, 'record_id': row['turn_id'], 'event_type': 'prompt' if row['role'] == 'student' else 'response',
            'channel': 'academic_ai', 'occurred_at': row['created_at'], 'sequence': row['turn_number'],
            'related_record_id': row['follow_up_to_turn_id'], 'response_source': 'scripted' if row['simulated'] else 'live',
        })
    for row in dataset.get('dialogue_turns', []):
        events.append({
            **row, 'record_id': row['turn_id'], 'event_type': 'scenario_dialogue', 'channel': 'scenario_dialogue',
            'sequence': row['turn_number'], 'related_record_id': row['follow_up_to_turn_id'],
        })
    for row in workspace:
        events.append({
            **row, 'record_id': row['action_id'], 'event_type': row['action_type'], 'channel': 'workspace',
            'sequence': row['action_sequence'], 'related_record_id': row['source_turn_id'],
        })
    _order_events(events)
    return {
        STUDY_SHEETS[0]: [list(ACTIVITY_COLUMNS), *(_cells(row, ACTIVITY_COLUMNS) for row in activity_rows)],
        STUDY_SHEETS[1]: [list(ACTION_COLUMNS), *(_cells(row, ACTION_COLUMNS) for row in events)],
    }


def study_student_numbers(sessions):
    ordered = sorted(sessions, key=lambda row: (row.get('created_at') or '', row['session_code']))
    return {row['session_code']: number for number, row in enumerate(ordered, 1)}


def _display_timestamp(value):
    try:
        stamp = event_timestamp(value)
    except ValueError:
        return value  # Readable as stored when a legacy timestamp is not ISO UTC.
    return datetime.fromisoformat(stamp[:-1]) if stamp else ''


def _display_speaker(record):
    if record['role']:
        return SPEAKER_LABELS.get(record['role'], record['role'])
    return 'Student' if record['event_type'] in ('tool_switch', 'final_submission') else 'System'


def build_readable_study_tables(dataset, student_numbers=None):
    if student_numbers is None:
        student_numbers = study_student_numbers(dataset.get('sessions', []))
    tables = {}
    for sheet, (headers, *rows) in build_study_tables(dataset).items():
        layout = STUDY_LAYOUTS[sheet]
        records = [dict(zip(headers, row)) for row in rows]
        records.sort(key=lambda row: (student_numbers[row['session_code']], row['activity_id']))
        output = [[label for _, label, _ in layout]]
        for row in records:
            row['student_number'] = f"Student {student_numbers[row['session_code']]:03d}"
            row['activity'] = f"Activity {row['activity_id']}"
            row['date_time'] = _display_timestamp(row.get('submitted_at', row.get('occurred_at')) or None)
            if 'event_type' in row:
                row['who'] = _display_speaker(row)
                row['action_type'] = ACTION_LABELS.get(row['event_type'], row['event_type'])
            output.append(_cells(row, [field for field, _, _ in layout]))
        tables[sheet] = output
    return tables

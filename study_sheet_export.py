"""Project the normalized Component 2 records into the linked two-tab Sheet."""

import re
from collections import Counter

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

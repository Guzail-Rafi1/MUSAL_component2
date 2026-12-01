"""Validation for consented, fictional workspace checkpoints."""

import re
from datetime import datetime

from research_privacy import redact_text


MAX_WORKSPACE_ACTIONS = 200
TOOLS = ('brief', 'document', 'chat', 'resources')
AI_CHECKPOINTS = {'before_ai': 'user', 'after_ai': 'assistant'}
ACTION_FIELDS = {'action_type', 'from_tool', 'to_tool', 'draft_word_count', 'draft_snapshot', 'occurred_at', 'source_turn_id'}


def normalise_workspace_actions(entries, activity, capture_snapshots):
    if not isinstance(entries, list) or len(entries) > MAX_WORKSPACE_ACTIONS:
        raise ValueError('Invalid workspace action list.')

    turns = {turn['turn_id']: turn['role'] for turn in activity['turns']}
    actions = []
    for entry in entries:
        if not isinstance(entry, dict) or set(entry) - ACTION_FIELDS:
            raise ValueError('Invalid workspace action.')
        kind = entry.get('action_type')
        count = entry.get('draft_word_count')
        source = entry.get('source_turn_id') or None
        previous, following = entry.get('from_tool'), entry.get('to_tool')
        if kind not in ('tool_switch', 'writing_checkpoint', *AI_CHECKPOINTS) or type(count) is not int or not 0 <= count <= 12000:
            raise ValueError('Invalid workspace checkpoint.')
        if kind == 'tool_switch' and (previous not in TOOLS or following not in TOOLS or previous == following):
            raise ValueError('Invalid workspace tool switch.')
        if source is not None and not isinstance(source, str):
            raise ValueError('Invalid AI checkpoint reference.')
        if (kind in AI_CHECKPOINTS and turns.get(source) != AI_CHECKPOINTS[kind]) or (kind not in AI_CHECKPOINTS and source):
            raise ValueError('The workspace checkpoint is missing its academic AI turn.')

        occurred_at = entry.get('occurred_at')
        if not isinstance(occurred_at, str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z', occurred_at):
            raise ValueError('Invalid workspace checkpoint timestamp.')
        try:
            datetime.fromisoformat(occurred_at.replace('Z', '+00:00'))
        except ValueError as error:
            raise ValueError('Invalid workspace checkpoint timestamp.') from error

        snapshot, redactions = None, 0
        if capture_snapshots and activity['id'] == 1 and kind in AI_CHECKPOINTS and isinstance(entry.get('draft_snapshot'), str):
            snapshot, redactions = redact_text(entry['draft_snapshot'], 12000)
            if redactions:
                snapshot = None
        actions.append({
            'action_type': kind, 'from_tool': previous if kind == 'tool_switch' else None,
            'to_tool': following if kind == 'tool_switch' else None, 'draft_word_count': count,
            'draft_snapshot': snapshot, 'occurred_at': occurred_at, 'source_turn_id': source, 'redaction_count': redactions,
        })
    return actions

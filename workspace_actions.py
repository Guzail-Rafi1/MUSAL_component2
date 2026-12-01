"""Validation for consented, fictional workspace checkpoints."""

from research_privacy import redact_text
from research_timestamps import event_timestamp


MAX_WORKSPACE_ACTIONS = 200
TOOLS = ('brief', 'document', 'chat', 'resources')
AI_CHECKPOINTS = {'before_ai': 'user', 'after_ai': 'assistant'}
ACTION_FIELDS = {'action_type', 'from_tool', 'to_tool', 'draft_word_count', 'draft_snapshot', 'occurred_at', 'source_turn_id'}


def normalise_workspace_actions(entries, activity, capture_snapshots, *, tracked=False):
    if not isinstance(entries, list) or len(entries) > MAX_WORKSPACE_ACTIONS:
        raise ValueError('Invalid workspace action list.')

    turns = {turn['turn_id']: turn for turn in activity['turns']}
    actions = []
    last_switch = None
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
        turn = turns.get(source, {})
        if (kind in AI_CHECKPOINTS and turn.get('role') != AI_CHECKPOINTS[kind]) or (kind not in AI_CHECKPOINTS and source):
            raise ValueError('The workspace checkpoint is missing its academic AI turn.')
        occurred_at = event_timestamp(entry.get('occurred_at'), required=True)
        if tracked and kind == 'tool_switch':
            switch = occurred_at, previous, following
            if {previous, following} != {'document', 'chat'} or switch == last_switch:
                continue
            last_switch = switch
        if tracked and kind in AI_CHECKPOINTS and occurred_at != turn['created_at']:
            raise ValueError('The workspace checkpoint timestamp must match its academic AI turn.')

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
    return sorted(actions, key=lambda row: row['occurred_at']) if tracked else actions

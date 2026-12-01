CREATE TABLE workspace_actions (
    action_id TEXT PRIMARY KEY,
    session_code TEXT NOT NULL,
    activity_id INTEGER NOT NULL,
    action_sequence INTEGER NOT NULL,
    action_type TEXT NOT NULL CHECK (action_type IN ('tool_switch', 'writing_checkpoint', 'before_ai', 'after_ai')),
    from_tool TEXT,
    to_tool TEXT,
    draft_word_count INTEGER NOT NULL,
    draft_snapshot TEXT,
    occurred_at TEXT,
    source_turn_id TEXT REFERENCES ai_turns(turn_id),
    redaction_count INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (session_code, activity_id) REFERENCES activities(session_code, activity_id) ON DELETE CASCADE,
    UNIQUE (session_code, activity_id, action_sequence)
);

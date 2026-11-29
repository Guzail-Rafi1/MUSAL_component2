ALTER TABLE decisions ADD COLUMN source_turn_id TEXT;

CREATE TABLE activity_dialogue (
    turn_id TEXT PRIMARY KEY,
    session_code TEXT NOT NULL,
    activity_id INTEGER NOT NULL CHECK (activity_id = 2),
    conversation_id TEXT NOT NULL,
    turn_number INTEGER NOT NULL,
    follow_up_to_turn_id TEXT,
    role TEXT NOT NULL CHECK (role IN ('student', 'character')),
    content TEXT NOT NULL,
    model_name TEXT NOT NULL,
    response_source TEXT NOT NULL CHECK (response_source IN ('participant', 'scenario_prompt', 'live', 'unavailable')),
    dialogue_stage TEXT NOT NULL,
    redaction_count INTEGER NOT NULL DEFAULT 0,
    FOREIGN KEY (session_code, activity_id) REFERENCES activities(session_code, activity_id) ON DELETE CASCADE,
    UNIQUE (conversation_id, turn_number)
);

CREATE INDEX activity_dialogue_session_idx ON activity_dialogue(session_code, activity_id, turn_number);

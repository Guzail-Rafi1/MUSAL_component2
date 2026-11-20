PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    session_code TEXT PRIMARY KEY,
    consent_status TEXT NOT NULL CHECK (consent_status IN ('consented','withdrawn','not_recorded')),
    completion_status TEXT NOT NULL CHECK (completion_status IN ('complete','incomplete','withdrawn')),
    mode TEXT NOT NULL CHECK (mode IN ('demo','live')),
    synthetic INTEGER NOT NULL CHECK (synthetic IN (0,1)),
    protocol_version TEXT NOT NULL,
    client_version TEXT NOT NULL,
    activity_count INTEGER NOT NULL DEFAULT 0,
    privacy_review_status TEXT NOT NULL DEFAULT 'pending' CHECK (privacy_review_status IN ('pending','approved','changes_required','rejected')),
    exclusion_status TEXT NOT NULL DEFAULT 'pending_review' CHECK (exclusion_status IN ('pending_review','included','excluded','withdrawn')),
    created_at TEXT NOT NULL,
    completed_at TEXT
);

CREATE TABLE IF NOT EXISTS raw_submissions (
    raw_submission_id TEXT PRIMARY KEY,
    session_code TEXT NOT NULL REFERENCES sessions(session_code) ON DELETE CASCADE,
    deidentified_payload_json TEXT NOT NULL,
    redaction_count INTEGER NOT NULL DEFAULT 0,
    received_at TEXT NOT NULL,
    immutable_sha256 TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS activities (
    activity_pk TEXT PRIMARY KEY,
    session_code TEXT NOT NULL REFERENCES sessions(session_code) ON DELETE CASCADE,
    activity_id INTEGER NOT NULL CHECK (activity_id IN (1,2)),
    scenario_version TEXT NOT NULL,
    ai_tool TEXT NOT NULL,
    conversation_id TEXT NOT NULL UNIQUE,
    completion_status TEXT NOT NULL CHECK (completion_status IN ('complete','incomplete')),
    prompt_count INTEGER NOT NULL DEFAULT 0,
    real_ai_turn_count INTEGER NOT NULL DEFAULT 0,
    simulated_ai_turn_count INTEGER NOT NULL DEFAULT 0,
    privacy_selfcheck INTEGER NOT NULL DEFAULT 0 CHECK (privacy_selfcheck IN (0,1)),
    submitted_at TEXT NOT NULL,
    UNIQUE (session_code, activity_id)
);

CREATE TABLE IF NOT EXISTS decisions (
    decision_id TEXT PRIMARY KEY,
    session_code TEXT NOT NULL REFERENCES sessions(session_code) ON DELETE CASCADE,
    activity_id INTEGER NOT NULL,
    decision_sequence INTEGER NOT NULL,
    decision_type TEXT NOT NULL,
    scenario_context TEXT NOT NULL,
    options_presented_json TEXT NOT NULL,
    selected_option_id TEXT NOT NULL,
    selected_option_label TEXT NOT NULL,
    observed_action TEXT NOT NULL,
    self_reported INTEGER NOT NULL DEFAULT 0 CHECK (self_reported IN (0,1)),
    FOREIGN KEY (session_code, activity_id) REFERENCES activities(session_code, activity_id) ON DELETE CASCADE,
    UNIQUE (session_code, activity_id, decision_sequence)
);

CREATE TABLE IF NOT EXISTS ai_turns (
    turn_id TEXT PRIMARY KEY,
    session_code TEXT NOT NULL REFERENCES sessions(session_code) ON DELETE CASCADE,
    activity_id INTEGER NOT NULL,
    conversation_id TEXT NOT NULL,
    turn_number INTEGER NOT NULL,
    pair_number INTEGER,
    follow_up_to_turn_id TEXT,
    role TEXT NOT NULL CHECK (role IN ('student','ai')),
    content TEXT NOT NULL,
    model_name TEXT NOT NULL,
    simulated INTEGER NOT NULL CHECK (simulated IN (0,1)),
    redaction_applied INTEGER NOT NULL DEFAULT 0 CHECK (redaction_applied IN (0,1)),
    redaction_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    FOREIGN KEY (session_code, activity_id) REFERENCES activities(session_code, activity_id) ON DELETE CASCADE,
    UNIQUE (conversation_id, turn_number)
);

CREATE TABLE IF NOT EXISTS task_responses (
    response_id TEXT PRIMARY KEY,
    session_code TEXT NOT NULL REFERENCES sessions(session_code) ON DELETE CASCADE,
    activity_id INTEGER NOT NULL,
    scenario_version TEXT NOT NULL,
    response_text TEXT NOT NULL,
    explicit_action_id TEXT,
    explicit_action_label TEXT,
    editing_decision TEXT NOT NULL DEFAULT 'unclear',
    verification_decision TEXT NOT NULL DEFAULT 'unclear',
    disclosure_decision TEXT NOT NULL DEFAULT 'not_asked',
    redaction_applied INTEGER NOT NULL DEFAULT 0 CHECK (redaction_applied IN (0,1)),
    redaction_count INTEGER NOT NULL DEFAULT 0,
    submitted_at TEXT NOT NULL,
    FOREIGN KEY (session_code, activity_id) REFERENCES activities(session_code, activity_id) ON DELETE CASCADE,
    UNIQUE (session_code, activity_id)
);

CREATE TABLE IF NOT EXISTS reflections (
    reflection_id TEXT PRIMARY KEY,
    session_code TEXT NOT NULL REFERENCES sessions(session_code) ON DELETE CASCADE,
    activity_id INTEGER NOT NULL,
    question_number INTEGER NOT NULL CHECK (question_number BETWEEN 1 AND 4),
    question_text TEXT NOT NULL,
    answer_text TEXT NOT NULL,
    redaction_applied INTEGER NOT NULL DEFAULT 0 CHECK (redaction_applied IN (0,1)),
    redaction_count INTEGER NOT NULL DEFAULT 0,
    submitted_at TEXT NOT NULL,
    FOREIGN KEY (session_code, activity_id) REFERENCES activities(session_code, activity_id) ON DELETE CASCADE,
    UNIQUE (session_code, activity_id, question_number)
);

CREATE TABLE IF NOT EXISTS ai_summaries (
    summary_id TEXT PRIMARY KEY,
    session_code TEXT NOT NULL REFERENCES sessions(session_code) ON DELETE CASCADE,
    activity_id INTEGER NOT NULL,
    prompt_summary TEXT,
    output_summary TEXT,
    interaction_summary TEXT,
    evidence_turn_ids_json TEXT NOT NULL DEFAULT '[]',
    model_name TEXT,
    generation_status TEXT NOT NULL CHECK (generation_status IN ('pending','generated','pending_model_unavailable','pending_approval','not_eligible_simulated','error')),
    ai_generated INTEGER NOT NULL DEFAULT 1 CHECK (ai_generated IN (0,1)),
    human_review_status TEXT NOT NULL DEFAULT 'pending' CHECK (human_review_status IN ('pending','approved','edited','rejected')),
    reviewer_note TEXT,
    generated_at TEXT,
    FOREIGN KEY (session_code, activity_id) REFERENCES activities(session_code, activity_id) ON DELETE CASCADE,
    UNIQUE (session_code, activity_id)
);

CREATE TABLE IF NOT EXISTS research_coding (
    coding_id TEXT PRIMARY KEY,
    session_code TEXT NOT NULL REFERENCES sessions(session_code) ON DELETE CASCADE,
    activity_id INTEGER NOT NULL,
    category TEXT NOT NULL,
    suggested_value TEXT NOT NULL,
    source_evidence_json TEXT NOT NULL DEFAULT '[]',
    coding_method TEXT NOT NULL,
    confidence TEXT NOT NULL CHECK (confidence IN ('low','moderate','high','not_applicable')),
    uncertainty_note TEXT,
    human_review_status TEXT NOT NULL DEFAULT 'pending' CHECK (human_review_status IN ('pending','accepted','edited','rejected')),
    reviewed_value TEXT,
    reviewer_note TEXT,
    updated_at TEXT NOT NULL,
    FOREIGN KEY (session_code, activity_id) REFERENCES activities(session_code, activity_id) ON DELETE CASCADE,
    UNIQUE (session_code, activity_id, category)
);

CREATE TABLE IF NOT EXISTS data_quality (
    quality_id TEXT PRIMARY KEY,
    session_code TEXT NOT NULL REFERENCES sessions(session_code) ON DELETE CASCADE,
    activity_id INTEGER,
    issue_code TEXT NOT NULL,
    severity TEXT NOT NULL CHECK (severity IN ('info','warning','critical')),
    description TEXT NOT NULL,
    requires_manual_review INTEGER NOT NULL DEFAULT 1 CHECK (requires_manual_review IN (0,1)),
    resolution_status TEXT NOT NULL DEFAULT 'open' CHECK (resolution_status IN ('open','resolved','accepted','excluded')),
    created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS review_audit (
    audit_id TEXT PRIMARY KEY,
    entity_type TEXT NOT NULL,
    entity_id TEXT NOT NULL,
    action TEXT NOT NULL,
    previous_value TEXT,
    new_value TEXT,
    reviewer_note TEXT,
    changed_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_activities_session ON activities(session_code);
CREATE INDEX IF NOT EXISTS idx_decisions_session_activity ON decisions(session_code, activity_id);
CREATE INDEX IF NOT EXISTS idx_turns_conversation ON ai_turns(conversation_id, turn_number);
CREATE INDEX IF NOT EXISTS idx_reflections_session_activity ON reflections(session_code, activity_id);
CREATE INDEX IF NOT EXISTS idx_coding_review ON research_coding(human_review_status, category);
CREATE INDEX IF NOT EXISTS idx_quality_open ON data_quality(resolution_status, severity);

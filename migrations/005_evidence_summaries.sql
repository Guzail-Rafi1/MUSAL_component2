ALTER TABLE ai_summaries ADD COLUMN evidence_summary_json TEXT;
ALTER TABLE ai_summaries ADD COLUMN evidence_model_name TEXT;
ALTER TABLE ai_summaries ADD COLUMN evidence_generated_at TEXT;
ALTER TABLE ai_summaries ADD COLUMN analysis_note TEXT;
ALTER TABLE ai_summaries ADD COLUMN reviewed_summary_json TEXT;
ALTER TABLE ai_summaries ADD COLUMN summary_reviewed_at TEXT;

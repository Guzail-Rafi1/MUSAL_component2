# Component 2 research data model and coding notes

## Relational model

The migration in `migrations/001_component2_research.sql` creates normalized SQLite tables:

| Table | Unit of record | Key links |
|---|---|---|
| `sessions` | one anonymous participation session | `session_code` |
| `raw_submissions` | immutable de-identified intake payload/hash | `session_code` |
| `activities` | one Activity 1 or Activity 2 record | `session_code`, `activity_id`, `conversation_id` |
| `decisions` | one research-relevant academic choice | `decision_id`, `session_code`, `activity_id` |
| `ai_turns` | one student or AI message, with document context retained for historical turns only | `turn_id`, `conversation_id`, `turn_number` |
| `task_responses` | one fictional response per activity | `session_code`, `activity_id` |
| `reflections` | one exact protocol question/answer | `session_code`, `activity_id`, `question_number` |
| `workspace_actions` | one deliberate tool switch or writing checkpoint, with optional consented Activity 1 draft text | `action_id`, `session_code`, `activity_id`, optional `source_turn_id` |
| `ai_summaries` | descriptive AI-use observations, archived summaries, and the evidence-based draft and reviewed findings for one activity | `session_code`, `activity_id` |
| `research_coding` | one provisional category suggestion | `coding_id`, `session_code`, `activity_id` |
| `data_quality` | one missing/simulated/privacy issue | `quality_id`, optional `activity_id` |
| `review_audit` | one researcher review change | entity type/ID and timestamp |

Foreign keys use cascading deletion only as a schema-integrity behavior. The application provides no participant-record deletion route; withdrawal/deletion must follow the approved institutional workflow.

## Missing-value conventions

- Blank: no value was recorded.
- `unclear`: the captured evidence is insufficient to determine the category.
- `not_applicable`: the category does not apply to the record.
- `skipped`: a participant explicitly skipped an optional step (when such a step exists).
- `pending`: automated or human processing has not been completed.
- `pending_model_unavailable`: Automated summary generation could not run.

## Provisional coding

Coding version is `component2-provisional-v1`. Suggestions cover task function, student intent, interaction pattern, reliance, verification behavior, disclosure reasoning, academic-integrity risk, risk indicators, and responsible-use indicators.

Every suggestion stores:

- source turn/decision/reflection evidence IDs;
- rule/coding method and version;
- confidence and an uncertainty note;
- human-review status, reviewed value, reviewer note, and update time.

Rule-based suggestions describe observable text or sequence only. Reliance, completed verification, and academic-integrity risk default to `unclear` unless approved human review determines otherwise. These fields are research coding aids, not scores, grades, misconduct findings, or probabilities.

## Normalized AI-use observation

Migration `003_ai_use_observations.sql` adds an analysis-ready observation to each activity. It records whether AI use is configured as required or optional, whether a non-empty student prompt was actually saved, prompt/response/follow-up counts, real or scripted response source, any recorded initial option, and the exact self-report from Reflection Question 2. Both activities use `ai_use_required=1` for `story-client-v3` and `story-client-v4`. In the current `story-client-v5` synthetic demo, opening Activity 1 directly does not record a first-tool choice. Activity 2 still records its explicit starting choice. An unused assistant is classified as `not_required_not_used`. Approved mode requires an exchange in both activities. Proofs used to verify submitted exchanges stay outside the stored or exported record.

The final status is event-based. A participant who selected `independent_work` but later sent a saved prompt is classified as `chatbot_used` with route `initial_independent_then_chatbot`. The initial option remains unchanged in `03_Decisions`; the normalized route does not overwrite raw data.

The fictional task response is compared with saved AI replies using exact normalized five-word sequences. Stored fields include shared and total phrase counts, percentage overlap, and the longest shared contiguous phrase. These are descriptive reproducibility measures only. They cannot establish that text was copied, that AI authored a response, how much a participant relied on AI, whether the participant understood the content, or whether misconduct occurred.

## Data-quality controls

The intake flags incomplete sessions, missing prompts/replies/task responses/reflections, scripted AI, and identifier redaction. All sessions begin at `privacy_review_status=pending` and `exclusion_status=pending_review`. A researcher must resolve privacy concerns and explicitly include a record before it can appear in the review-approved export.

## Summary constraints

OpenAI research analysis and summary generation are disabled. Local event counts, descriptive overlap measures and rule-based coding remain available to researchers. New rows retain the existing summary schema and mark `ai_generated=0`.

Migration `005_evidence_summaries.sql` stores historical model drafts and their provenance alongside separate reviewed versions. Researchers can approve, edit or reject an archived draft with a note. The application checks cited record IDs locally, creates an audit record and preserves the original findings. The detailed Excel workbook retains the archived findings and supporting IDs.

## Workspace checkpoints and Google Sheets

Migration `006_workspace_actions.sql` records word counts at tool switches, before a successful academic AI exchange, on receipt of its reply and when leaving the writing workspace to continue. A checkpoint measures the draft at that moment. It does not establish authorship or even whether AI text was used. Free-text snapshots require `MASUL_DRAFT_SNAPSHOTS_ENABLED=1` in the synthetic deployment and individual consent. Activity 1 snapshots use the existing identifier screening and stay outside the academic chat request.

The linked Google Sheet projects one row per activity into **Student Activity Records**, including the four reflection answers. **AI Conversations & Actions** contains the underlying events joined by anonymous session and activity. The legacy workbook copy preserves earlier fields and sheet-only history. The two operational tabs upsert by record ID.

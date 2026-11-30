# Component 2 research data model and coding notes

## Relational model

The migration in `migrations/001_component2_research.sql` creates normalized SQLite tables:

| Table | Unit of record | Key links |
|---|---|---|
| `sessions` | one anonymous participation session | `session_code` |
| `raw_submissions` | immutable de-identified intake payload/hash | `session_code` |
| `activities` | one Activity 1 or Activity 2 record | `session_code`, `activity_id`, `conversation_id` |
| `decisions` | one research-relevant academic choice | `decision_id`, `session_code`, `activity_id` |
| `ai_turns` | one student or AI message, including the exact fictional document context supplied with a prompt | `turn_id`, `conversation_id`, `turn_number` |
| `task_responses` | one fictional response per activity | `session_code`, `activity_id` |
| `reflections` | one exact protocol question/answer | `session_code`, `activity_id`, `question_number` |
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

When `MASUL_ANALYSIS_ENABLED=1`, `research_analysis.py` uses the server-side OpenAI connection to analyse each eligible completed synthetic activity separately. The evidence includes the scenario version, saved academic chat turns and follow-up links, saved scenario dialogue, research decisions, the fictional task response and the four reflections. The server screens free text again before processing. Real participant, withdrawn, excluded, incomplete, simulated and privacy-rejected records are ineligible. Generation is off by default.

OpenAI returns separate observed-action and self-report findings, using “Not observed” or “Unclear” where appropriate. The server validates the JSON and checks that every substantive finding cites permitted record IDs from that activity and section. Researchers verify whether the cited records support the findings. Existing phrase-overlap measures and coding suggestions are outside the model input. A failed request leaves the activity available for retry.

Migration `005_evidence_summaries.sql` stores the original model draft and its provenance alongside a separate reviewed version. New drafts are **AI-generated — Pending Researcher Review**. Researchers can approve, edit or reject a draft with a note. Each change creates an audit record and preserves the original draft, archived summaries and source records. `08_AI_Summaries` exports the findings and supporting IDs for Excel and the configured Google Sheets snapshot.

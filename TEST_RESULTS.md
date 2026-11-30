# Test results

## OpenAI provider cleanup — 30 November 2026

- Passed 24 Python tests and 12 JavaScript tests. Coverage includes private demo access, separate chat records, model provenance, summary evidence and preserving raw data when generation fails.
- Three complete Chrome routes passed at desktop and mobile widths with simulated OpenAI responses and Google Sheets sync disabled. They covered optional academic chat, eight reflections, the fictional finale, save retry, withdrawal and researcher access.

## Dialogue, story clock and side guide — 27 November 2026

- 19 Python tests and 12 JavaScript tests passed, including repeating the alarm, stopping it on the phone transition, and distinguishing deployment failures with the previous local model.
- Four Chrome journeys covered the new speech and thought bubbles, the clock and guide, and opening Activity 1 directly in the laptop. One used the previous local model in both activities and exchanged multiple messages with Maya. Three skipped AI entirely. Each reached the final screen with eight reflections.

## Previous layout with optional demo chat — 26 November 2026

- 18 Python tests and 11 JavaScript tests passed. The v5 demo accepts two completed activities with zero chat turns, while approved mode still requires live exchanges. Submitted replies still require valid proofs.
- Chrome passed four complete routes through the restored story and tabbed workspace at desktop and mobile widths. One route used the previous local model for Maya on the phone and at the library, plus both academic conversations. Three routes continued through both activities without chat. All four saved eight reflections and the privacy confirmations.

## Local model and interactive workspace — 26 November 2026

- 17 Python research tests and 11 JavaScript tests passed, including outage responses, verification of live exchanges, and exclusion of optional workspace events.
- Headless Chrome completed three first-time journeys at 1440px, 390px and 320px with the previous local model. Tests covered the phone alarm and 8:05 reveal, notification flow, both travel choices, Maya recalling a fictional detail across scenes, AI-first and document-first work, formatting, split view, resizing, closing and reopening, and retry after a simulated connection error.
- The completed synthetic submissions contained two separate real AI conversations per session, linked follow-up turns where sent, eight reflections, and the required privacy confirmations. Optional draft sharing was verified. Maya’s messages, proof fields and workspace events were absent from the researcher records. Google Sheets sync was disabled during these runs.

## Screen-based redesign — 26 November 2026

- All 14 Python research tests and 10 JavaScript audio/static tests passed. The tests cover the two-exchange requirement, exact reflections, identifier screening, synthetic/live distinction, research exports, and Maya’s allowlisted model response and fallback.
- Chrome completed four synthetic paths covering both breakfast selections, both travel routes, both Activity 1 starting approaches, and all four Activity 2 choices. The browser verified the fictional clock, keyboard-accessible laptop tabs, draft retention, both privacy gates, withdrawal, researcher access, and layouts at 320px and 390px.
- Each saved browser run contained two distinct conversation IDs, four turns and eight reflection records. Both activities were classified as meeting the interaction requirement.
- Live local model requests timed out during verification. Browser paths used labelled scripted demo replies and Maya’s authored fallback. The model selection contract was exercised with mocked replies. No Google Sheet sync or live research storage was used in this run.

## Soundtrack update — 25 November 2026

- All 10 audio/static tests and all 12 research-data tests passed.
- A headless Chrome run exercised both breakfast branches, both Activity 1 approaches, all four Activity 2 options, the independent-only report path, and the finished-story cue using synthetic records. The browser measured audible score output at dawn and a much quieter room tone after the transition to the report.
- The volume slider and mute button both fit the 390 × 844 phone viewport. Simulated Web Audio tests also verified the 1.5-second fade, the choice-neutral activity mix, chatbot ducking, muting and reduced-motion behavior.

## Earlier verification

All checks below passed against the local synthetic/demo configuration on `http://127.0.0.1:8766/`.

## Automated data tests

`python -m unittest discover -s tests -v`

- 12/12 passed.
- Covered SQLite foreign keys and chronological turns; two linked activities; exact four-question reflections; incomplete records; identifier redaction; story/audio field exclusion; summary evidence validation; model-unavailable pending state; preservation of raw turns; audited code review; approved-only filtering; formula-injection escaping; exact 12-sheet workbook; Google Sheets snapshot parity and webhook receipt handling; absence of grading/Component 3 coding; the initial-independent-to-chatbot observation with descriptive assignment/AI phrase overlap; and a complete Activity 2 record with no optional prompt or missing-AI warning.

## Audio/static tests

`node tests/test_audio.cjs`

- 8/8 passed.
- Covered five adaptive soundscapes, all authored destinations, accessible quiet/capped controls, privacy separation, exact scenario/reflection presence, the independent document/optional-AI/no-marks contract, direct Activity 1 reflection navigation without redundant output cards, the unverified Activity 2 AI assignment with separate decision and acknowledgement fields, and removal of visible model branding from participant and researcher interfaces.

JavaScript and Python syntax checks also passed for the story client, dashboard client, server, store, exporter, analysis process, and seed script.

The Render deployment configuration also passed a startup smoke check using `HOST=0.0.0.0`, Render's dynamic `PORT`, and a separate persistent data directory. Runtime databases, generated workbooks, caches and secrets are excluded from Git.

The Google Sheets receiver was validated locally with a mocked Apps Script receipt. A live write remains intentionally untested until the target Sheet owner deploys and authorizes the included Apps Script web app; no Google secret is stored in the repository or browser code.

## Browser branch test

`node tests/browser_story_test.mjs`

- Passed four branch families and all four Activity 2 initial actions through one neutral final page.
- Passed all Activity 1 chats, three optional Activity 2 chats, one Activity 2 route with no chat, separate fictional task responses, and eight reflections.
- Confirmed saving the Activity 1 report opens its four reflections directly, with no intermediate output-handling cards or scenes.
- Confirmed Activity 2 presents the completed AI-generated answer as unverified, requires a decision explanation plus an acknowledgement decision, and prefills the exact acknowledgement/disclosure reflection without locking it.
- Confirmed Activity 2 labels the chatbot optional, saves successfully without a prompt, and opens the four reflections directly without the redundant three-card decision or intermediate branch scenes.
- Passed the independent-first Activity 1 route without opening AI: the accepted document unlocked continuation, retained its draft, and kept the AI panel available.
- Passed the full-height workspace, document-only and AI-only minimized views, full-screen entry/exit, and draft persistence across view changes.
- Passed the interactive Maya phone reply, coffee and orange-juice branches, bus scene, deadline reveal, and both Activity 1 starting approaches.
- Confirmed all three new generated WebP assets load in their intended scenes and the fictional workspace clock is present.
- Confirmed scene artwork renders under the existing strict Content Security Policy without enabling unsafe inline styles.
- Confirmed the fictional Maya reply remains outside the approved research payload.
- Passed adaptive audio profile changes.
- Passed 390 × 844 phone viewport checks with no page/control overflow.
- Passed responsive researcher dashboard loading multiple anonymous sessions and both export controls.
- Confirmed the dashboard reports observed chatbot use, independent-to-chatbot transitions, missing required AI records, all selected options, self-reported output use, and assignment/AI phrase-comparison limits.
- Passed dawn → campus → library → midnight scroll background transitions.

## Workbook/API verification

The live `/api/export` response opened successfully with `openpyxl` and contained the 12 expected worksheets, 11 filtered data tables, two overview charts, linked session/activity records, and no formula cells introduced by free text. The latest four-branch browser run produced 4 anonymous sessions, 8 activity records, 14 conversation turns, 7 derived prompt-response pairs, 32 reflection records, and 72 provisional coding records. Optional Activity 2 AI turns appeared in `04_AI_Turns` when used, decision explanations in `06_Task_Responses`, and acknowledgement/disclosure answers under exact Question 3 rows in `07_Reflections`.

The same export contained 8 normalized AI-use observations in `08_AI_Summaries`: all 4 Activity 1 records met their required prompt/response record, 3 Activity 2 records used the optional chatbot, and 1 Activity 2 record was marked `not_required_not_used`. The 2 Activity 1 routes that selected “Start it myself” were classified as `initial_independent_then_chatbot`. Every academic option remained sequenced in `selected_options_json`; phrase comparison remains unavailable when no AI response exists and always carries the warning that overlap is not proof of copying or AI authorship.

The previous local model endpoint was also tested with the exact vague prompt `i have assignment help me understand`. It returned a task-aware explanation of the known fictional short-report assignment and three starting approaches, without asking for the student’s subject or replaying the fixed protocol as a student message. The exact fictional document context supplied with each prompt is now retained in the normalized turn record and both Excel conversation views.

## Limits

- Component 2 Protocol v1.0 was inspected. The persistent report/AI workspace remains an interface adaptation pending PI review; the protocol-prohibited marks feature is replaced by a neutral completion/privacy check.
- Tests use fictional records only. They do not authorize live research collection or validate university infrastructure, institutional authentication, retention/deletion operations, or HREC approval.
- Automated identifier screening cannot guarantee anonymity; manual privacy review remains required.

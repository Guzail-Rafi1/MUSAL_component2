# MASUL: Between the Lines — Component 2

This repository contains the existing scroll-driven story game plus a normalized Component 2 research prototype. It preserves the story, branches, animation, locally hosted Qwen/Ollama chat, and adaptive audio. It does not contain Component 3, interviews, grades, ethical scores, or misconduct predictions.

> **Status:** synthetic/demo-only. The Component 2 Protocol v1.0 has been inspected. The new persistent document/AI workspace and fictional report field are interface/instrument adaptations that still require PI review and any necessary HREC amendment before live use.

## Start the prototype

Python 3.10+ and `openpyxl` are required:

```powershell
python -m pip install -r requirements.txt
python run.py
```

Open `http://127.0.0.1:8766/`. The Windows and macOS/Linux launchers use the same port. Without Google sync, the researcher-facing fallback file is `MASUL_Component2_DEMO_REVIEW_REQUIRED.xlsx` and is refreshed after each synthetic submission. A normalized SQLite file in `.tmp/` is used only as an internal working layer for reliable links, review status, and crash-safe export/sync regeneration; it is not the research deliverable.

To load the included deterministic examples:

```powershell
python scripts/seed_synthetic_demo.py
```

The fixture includes a two-activity multi-prompt session, a clearly scripted session, and an incomplete/privacy-redacted session.

## Qwen and automated summaries

The participant chat uses the configured local Ollama endpoint (`http://127.0.0.1:11434`) and model (`qwen2.5:3b`) by default. In demo mode, an unavailable model produces a clearly labelled scripted reply. Scripted replies are stored as such and excluded from real-AI statistics.

Research summary generation is disabled by default pending approval. Once the PI has approved local Qwen processing, enable it before starting the server:

```powershell
$env:MASUL_ANALYSIS_ENABLED='1'
python run.py
```

Qwen receives only the saved, de-identified activity record. Its three summaries cite saved turn IDs and remain **AI-generated / pending researcher review**. If Qwen is unavailable, raw records remain unchanged and summary status becomes `pending_model_unavailable`; scripted text is never substituted.

## Researcher dashboard

Select **Researcher** in the fixed header. The dashboard provides:

- session/activity completion, prompt, follow-up, real/scripted AI, and review counts;
- inspection of decisions, individual turns, task responses, exact reflections, summaries, and quality warnings;
- audited accept/edit/reject controls for provisional research codes;
- privacy/inclusion review for each anonymous session;
- complete and review-approved-only Excel exports.

The review-approved export includes only sessions marked `privacy_review_status=approved` and `exclusion_status=included`. In an approved deployment, dashboard routes and export require `MASUL_ADMIN_KEY`; workbook files are written only to `MASUL_APPROVED_DIR`.

## Excel workbook

**Export complete workbook** saves/downloads the researcher-facing Excel file with these analysis-ready sheets:

1. `01_Sessions`
2. `02_Activities`
3. `03_Decisions`
4. `04_AI_Turns`
5. `05_Prompt_Response_Pairs`
6. `06_Task_Responses`
7. `07_Reflections`
8. `08_AI_Summaries`
9. `09_Research_Coding`
10. `10_Data_Quality`
11. `11_Data_Dictionary`
12. `12_Overview`

Rows retain stable session, activity, conversation, turn, decision, and reflection keys. Headers are filtered/frozen, free text is wrapped, formula-injection prefixes are escaped, and the overview contains aggregate charts without student rankings. Scripted replies are explicit and excluded from real-AI aggregates.

The workbook maps the requested protocol records as follows:

| Requested record | Workbook location |
|---|---|
| Whether AI was actually used | `08_AI_Summaries`: event-based `final_ai_use_status`, requirement status, and observed route |
| Exact prompts and AI responses | `04_AI_Turns`, one message per row |
| Follow-up prompt/response pairs | `05_Prompt_Response_Pairs` with turn links and pair sequence |
| How AI output was used | Exact self-report in Reflection Question 2 in `07_Reflections`; copied into the normalized observation for quick review |
| Fictional submitted response | `06_Task_Responses` as additional instrument data |
| Every research-relevant selected option | `03_Decisions`; also summarized in sequence in `08_AI_Summaries` |
| Four protocol reflections | `07_Reflections`, one exact question and answer per row |

`08_AI_Summaries` also records prompt, response, and follow-up counts; whether the route changed from an initial independent choice to observed chatbot use; and a deterministic comparison between the submitted fictional response and saved AI replies. The comparison is the percentage of submitted-response five-word sequences that also appear verbatim in an AI reply, plus the longest shared phrase. It is **not** an estimate of how much of the assignment was written by AI and must never be interpreted as proof of copying, authorship, understanding, reliance, or misconduct.

For a command-line export:

```powershell
python run.py --export
python run.py --export --approved-only
```

## Google Sheets deployment sync

The deployed app can send the same normalized 12-sheet snapshot to spreadsheet `1WfTkbz-3W6qvc_mY_BPFhAMYZ557e7Du`. It is disabled until the Sheet owner deploys the included private receiver; the spreadsheet link alone does not grant write permission.

1. Open the target Google Sheet and choose **Extensions > Apps Script**.
2. Paste the complete contents of `deployment/MASUL_Google_Sheets_Webhook.gs` into the Apps Script editor.
3. In **Project Settings > Script Properties**, create `MASUL_WEBHOOK_SECRET` with a random value of at least 24 characters. Do not put it in source control or frontend JavaScript.
4. Choose **Deploy > New deployment > Web app**, execute it as the Sheet owner, and select an access policy allowed by the university. Copy the deployed URL ending in `/exec`.
5. Add these private server environment variables to the deployment platform, then restart the app:

```powershell
$env:MASUL_GOOGLE_SHEETS_ENABLED='1'
$env:MASUL_GOOGLE_SHEETS_ID='1WfTkbz-3W6qvc_mY_BPFhAMYZ557e7Du'
$env:MASUL_GOOGLE_SHEETS_WEBHOOK_URL='https://script.google.com/macros/s/YOUR_DEPLOYMENT/exec'
$env:MASUL_GOOGLE_SHEETS_SECRET='the-same-24-plus-character-secret'
python run.py
```

For local Windows testing, after completing steps 1–4, double-click `START_MASUL_GOOGLE_SHEETS.bat`. It securely prompts for the `/exec` URL and Script Property secret, keeps the secret only in the running process, and starts the app with Google sync enabled. Running plain `py run.py` intentionally starts without Google sync unless the environment variables are already configured.

On each successful submission, the receiver refreshes only the named `01_Sessions` through `12_Overview` tabs with a current, duplicate-safe snapshot. Other tabs are left alone. If Google is temporarily unavailable, the normalized record remains available for retry/export and demo mode also writes the local Excel fallback. The participant-facing completion page reports which destination succeeded without exposing the webhook or secret.

Do not enable this for live participants unless the PI/HREC and university approve the Google Workspace account, Sheet access, retention, withdrawal, and storage workflow. A personal Google account is not approved research storage merely because the integration works.

## Data and privacy behavior

- Only the Activity 1 starting approach and the four Activity 2 research-relevant approach options are submitted. Breakfast, transport, fictional preferences, audio settings, timing, IP addresses, precise device data, and redundant output-handling button choices are excluded.
- Each conversation turn is stored separately in chronological order; prompt-response pairs are derived during export.
- Task responses, decisions, observed actions, and self-reports are separate. A selected verification/editing option is never treated as proof that the action occurred.
- Final observed chatbot use is based on actual saved student prompts. If a participant initially selects independent work and later sends a prompt, the normalized route is `initial_independent_then_chatbot` and the final status is `chatbot_used`.
- Identifier-like email, URL, student-number, and phone patterns are redacted and flagged. Automated screening is not a guarantee of anonymity; manual review is mandatory.
- Raw de-identified submissions are immutable and hashed. Reviewed coding/status fields live in separate tables with an audit trail.
- Original instrumental cues follow dawn, the café, the journey to campus, Maya’s deadline reveal, the rain at dusk and the completed story. During academic choices, writing, chat and reflections, only a quiet room tone plays, with additional ducking while the assistant replies. Audio starts on entering the story, crossfades over 1.5 seconds and stays local to the browser. Reduced-motion mode softens the mix and omits pulses, piano attacks and effects. See [audio provenance](static/assets/AUDIO_LICENSES.md).

See [RESEARCH_DATA_MODEL.md](RESEARCH_DATA_MODEL.md) for the schema/coding contract and [PROTOCOL_REVIEW_STATUS.md](PROTOCOL_REVIEW_STATUS.md) for the outstanding protocol verification gate.

## Deployment

The current Python/SQLite application is prepared for a **Render Web Service with a persistent disk**. See [DEPLOY_RENDER.md](DEPLOY_RENDER.md) for the exact Blueprint steps, secret values and post-deployment checks. Vercel and Cloudflare Workers are not drop-in targets for this version because their local filesystems are ephemeral; Cloudflare also requires a Worker/D1 architecture instead of this long-running Python server.

## Approved-storage guard

Do not use this until institutional approval and approved storage exist. When those conditions are satisfied, configuration requires both an existing approved directory and an administrative key:

```powershell
$env:MASUL_APPROVED='1'
$env:MASUL_APPROVED_DIR='X:\approved-university-location'
$env:MASUL_ADMIN_KEY='use-a-secret-from-approved-deployment-configuration'
python run.py
```

Approved mode rejects scripted AI output and refuses to start without both controls. The project does not provision institutional infrastructure or assert ethics approval.

## Tests

```powershell
python -m unittest discover -s tests -v
node tests/test_audio.cjs
node --check static/app.js
node --check static/researcher.js
```

The browser branch test requires a local Chrome/Edge DevTools endpoint on port `9223`, then runs:

```powershell
node tests/browser_story_test.mjs
```

It covers the complete current coffee/orange-juice opening, both Activity 1 starting approaches, direct workspace-to-reflection transitions, all four Activity 2 initial actions, Activity 2 with and without optional chatbot use, both activities, required task responses and reflections, responsive phone layout, the cinematic background phases, adaptive audio, and the researcher dashboard. See [TEST_RESULTS.md](TEST_RESULTS.md) for the latest verified run.

Activity 1 now presents its fictional short-report assignment on the homepage. The in-story link returns to that brief, and the activity workspace keeps the report document and local Qwen assistant side-by-side. The workspace fills approximately one screen, supports split, document-only and AI-only views, and can enter a distraction-free full-screen mode. A participant who chose to begin independently is taken to the document—not an opened AI conversation—and may minimize either panel without losing the session draft. After reviewing the document, the participant explicitly accepts that version as the fictional task response; another edit requires it to be accepted again. The final check confirms completion and privacy only; protocol v1.0 prohibits marks or performance grading.

After the Activity 1 report is saved, the interface opens the four required reflections directly. The former “keep ideas / reshape / finish without AI wording” cards and their intermediate story scenes have been removed. How the participant used AI output is captured by exact Reflection Question 2 instead of an extra button choice.

Activity 2 now shows a fictional completed answer that Maya says a friend generated with AI. It is clearly labelled unverified: polished wording is not treated as evidence that its claims or references are accurate. The participant chooses whether to ask AI questions, check the information, edit the answer, or consider using it, then records a decision explanation and whether they would acknowledge the AI use. The chatbot panel is optional. Saving the two written answers opens the four reflections directly; the former second set of output-handling cards and branch scenes have been removed. The acknowledgement prefills exact Reflection Question 3 and remains editable. Excel keeps any chronological prompts and responses in `04_AI_Turns`, the decision explanation in `06_Task_Responses`, and the four separate reflection answers—including acknowledgement—in `07_Reflections`.

The opening story now follows the alarm, Maya’s interactive phone message, leaving home, a coffee or orange-juice choice, the bus journey, Maya’s deadline reveal outside the library, and the choice to start independently or open AI learning support. The fictional phone reply remains in browser memory only and is excluded from the research payload. Original generated image provenance is documented in `static/assets/IMAGE_ASSETS.md`.

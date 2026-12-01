# MASUL: Between the Lines — Component 2

MASUL Component 2 is a screen-by-screen campus story with a normalized research backend, OpenAI chat, and adaptive audio. The participant chooses a fictional route through campus and completes two non-assessed AI activities.

The participant flow runs from consent through the looping alarm, Maya’s messages, breakfast, transport and the library. Every scene has a short navigation tip. The side clock advances with the story and shows the fictional time remaining after the deadline reveal. It never blocks progress. The library dialogue opens Activity 1 directly in the laptop, with separate Assignment, Document, AI chat and Resources tabs. Each activity requires the fictional response and its four protocol reflections before final privacy review. In the private synthetic demo, Activity 2 requires one completed academic AI exchange before continuing to Maya. Both activities offer optional chat in the public preview. This deployment supports synthetic sessions only.

Maya uses separate character and scene instructions. The phone and library chats before Activity 1 share recent messages held in browser memory. Those conversations, story selections and the fictional clock stay outside the research record. Navigation pop-ups explain controls and can be dismissed. When the participant sends a message to the Activity 1 assistant, the record retains the exact de-identified fictional draft context supplied with the prompt. Use the institution-issued Participant Information Sheet for the full consent and withdrawal terms.

> **Status:** synthetic/demo-only. The redesigned interface and additional instrument fields still require PI review and any necessary HREC amendment before live use. See [the protocol review](PROTOCOL_REVIEW_STATUS.md).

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

The fabricated fixtures cover a two-activity multi-prompt session, a labelled scripted session, and an incomplete/privacy-redacted session.

## OpenAI chat and automated summaries

Maya’s earlier story chats and the academic assistant use OpenAI with separate instructions. The default model is `gpt-4.1-mini`. If a request fails, participants can retry. The backend verifies submitted exchanges against signed model replies and discards the verification proofs before storage and export. Archived records retain their original provider and model labels.

Set `OPENAI_API_KEY` in the server environment to enable rate-limited live chat on the regular homepage. Set `MASUL_DEMO_PASSWORD` (at least 16 characters) to test synthetic research submission. Append `#demo=YOUR_DEMO_CODE` to the homepage URL or enter the code in the privacy review at the end of a fictional run. Set `MASUL_ADMIN_KEY` separately for the Researcher dashboard. [Render environment setup](DEPLOY_RENDER.md#use-openai-in-the-synthetic-demo)

**Ask AI** opens the current activity’s workspace chat from anywhere in that activity, including its reflection screen. Both views share the message draft and transcript. The submitted exchange is recorded once under the corresponding activity.

After both reflections, the fictional campus portal accepts the Activity 1 report from the workspace. The simulation stays in the browser. On **Deadline Survived!**, participants can review privacy and choose **Save research responses**. When Google Sheets sync is configured, the page confirms the research save after the backend confirms that sync. An unconfirmed save can be retried with the same session.

Activity 2 in the synthetic demo opens at the library table with Maya’s draft. A short help pop-up introduces the AI assistant the first time it opens. The final conversation about advice, disclosure and reasoning uses local answer rules and neutral scripted replies. Clarification questions keep the conversation open, and reflection becomes available once those three points are covered. Submitted dialogue appears in `04_AI_Turns` with `conversation_kind` set to `scenario_dialogue`. Scripted lines use `response_source=scenario_prompt` and carry no model name. `03_Decisions` links only stated answers to their source turns and records deliberate switches to the AI chat tab. The academic chat and four protocol reflections retain their own records.

Research summary generation is disabled by default. For private synthetic tests with OpenAI configured, enable generation before starting the server.

```powershell
$env:MASUL_ANALYSIS_ENABLED='1'
python run.py
```

In the Researcher dashboard, select **Run evidence summaries** to process saved activities. The server sends each eligible completed synthetic activity to OpenAI separately. Findings distinguish recorded actions from what participants said in reflections or dialogue. Each substantive finding cites its supporting record IDs and the draft starts as **AI-generated — Pending Researcher Review**. If generation fails, the original record is retained and the analysis can be retried. Real participant records are ineligible for processing in this prototype.

## Researcher dashboard

Select **Researcher** in the footer. The dashboard provides:

- session/activity completion, prompt, follow-up, real/scripted AI, and review counts;
- inspection of decisions, individual turns, task responses, exact reflections, summaries, and quality warnings;
- audited approve, edit and reject controls for AI summaries, with links to their supporting records;
- audited accept, edit and reject controls for provisional research codes;
- privacy/inclusion review for each anonymous session;
- complete and review-approved-only Excel exports.

The review-approved export includes only sessions marked `privacy_review_status=approved` and `exclusion_status=included`. For the new summary fields, it shows only researcher-approved or edited findings. Dashboard and export routes require the configured `MASUL_ADMIN_KEY`.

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
| Every research-relevant selected option | `03_Decisions`, with selection metadata also preserved in `08_AI_Summaries` |
| Four protocol reflections | `07_Reflections`, one exact question and answer per row |

`08_AI_Summaries` has separate columns for OpenAI's observed-action findings, its self-report findings and the researcher's reviewed versions. Each exported finding includes its supporting record IDs. The complete export also retains archived summaries and existing descriptive counts and phrase-overlap metadata. Those metrics remain separate from the evidence supplied to OpenAI. The same summary columns are available in the configured Google Sheets snapshot. [Research data model](RESEARCH_DATA_MODEL.md#summary-constraints)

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

On each successful submission, the receiver refreshes only the named `01_Sessions` through `12_Overview` tabs with a current, duplicate-safe snapshot. Other tabs are left alone. If Google is temporarily unavailable, the normalized record remains available for retry/export and demo mode also writes the local Excel fallback. The participant receives a submission confirmation and researchers can review the saved record in the dashboard.

Do not enable this for live participants unless the PI/HREC and university approve the Google Workspace account, Sheet access, retention, withdrawal, and storage workflow. A personal Google account is not approved research storage merely because the integration works.

## Data and privacy behavior

- The activities record written responses and reflections. Activity 2 also records its explicit starting choice. Model exchanges are recorded when used. Tab events, hint usage, the fictional clock and tool durations are excluded.
- Each conversation turn is stored separately in chronological order; prompt-response pairs are derived during export.
- Task responses, decisions, observed actions, and self-reports are separate. A selected verification/editing option is never treated as proof that the action occurred.
- Final observed chatbot use is based on actual saved student prompts. If a participant initially selects independent work and later sends a prompt, the normalized route is `initial_independent_then_chatbot` and the final status is `chatbot_used`.
- Identifier-like email, URL, student-number, and phone patterns are redacted and flagged. Automated screening is not a guarantee of anonymity; manual review is mandatory.
- Raw de-identified submissions are immutable and hashed. Reviewed coding/status fields live in separate tables with an audit trail.
- Original instrumental cues follow dawn, the café, the journey to campus, Maya’s deadline reveal, the second message and the completed story. During academic choices, writing, chat and reflections, only a quiet room tone plays, with additional ducking while the assistant replies. Audio starts on entering the story, crossfades over 1.5 seconds and stays local to the browser. Reduced-motion mode softens the mix and omits pulses, piano attacks and effects. See [audio provenance](static/assets/AUDIO_LICENSES.md).

See [RESEARCH_DATA_MODEL.md](RESEARCH_DATA_MODEL.md) for the schema/coding contract and [PROTOCOL_REVIEW_STATUS.md](PROTOCOL_REVIEW_STATUS.md) for the outstanding protocol verification gate.

## Deployment

The current Python/SQLite application is prepared for a **Render Web Service with a persistent disk**. See [DEPLOY_RENDER.md](DEPLOY_RENDER.md) for the exact Blueprint steps, secret values and post-deployment checks. Vercel and Cloudflare Workers are not drop-in targets for this version because their local filesystems are ephemeral; Cloudflare also requires a Worker/D1 architecture instead of this long-running Python server.

## Synthetic-only guard

Keep `MASUL_APPROVED=0`. The server rejects live research mode. A real study deployment requires its own university-approved storage and AI-processing arrangements.

## Tests

```powershell
python -m unittest discover -s tests -v
node tests/test_audio.cjs
node --check static/app.js
node --check static/researcher.js
```

The browser branch test requires a local Chrome/Edge DevTools endpoint on port `9223`, a synthetic server with working OpenAI chat and Google Sheets sync disabled. Set the test process?s `MASUL_DEMO_PASSWORD` and `MASUL_ADMIN_KEY` to the test server?s values. Run it against a separate demo data directory. Override the app and browser addresses with `MASUL_APP_URL` and `MASUL_CDP_URL` if needed.

```powershell
node tests/browser_story_test.mjs
```

The test covers Maya’s recall across scenes, breakfast and travel branches, the original workspace tabs, optional live chats with follow-ups, completing both activities without a chat, eight reflections, privacy gating, withdrawal and the researcher dashboard. See [TEST_RESULTS.md](TEST_RESULTS.md). The generated illustrations are documented in [image provenance](static/assets/IMAGE_ASSETS.md).

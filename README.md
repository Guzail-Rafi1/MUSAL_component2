# MASUL: Between the Lines — Component 2

MASUL Component 2 is a screen-by-screen campus story with a normalized research backend, OpenAI chat, and adaptive audio. The participant chooses a fictional route through campus and completes two non-assessed AI activities.

The participant flow runs from consent through the looping alarm, Maya’s messages, breakfast, transport and the library. Every scene has a short navigation tip. The side clock advances with the story and shows the fictional time remaining after the deadline reveal. It never blocks progress. The library dialogue opens Activity 1 directly in the laptop, with separate Assignment, Document, AI chat and Resources tabs. Each activity requires the fictional response and its four protocol reflections before final privacy review. Activity 1 chat is optional. Activity 2 requires one completed academic AI exchange before continuing to Maya on both the normal and private links. This deployment supports synthetic sessions only.

Maya uses separate character and scene instructions. The morning and library chats before Activity 1 share recent messages held in page memory. Those conversations, story selections and the fictional clock stay outside the research record. Navigation pop-ups explain controls and can be dismissed. Activity 1 chat sends the participant’s messages and recent chat turns. The fictional document is saved separately as a task response when the participant submits research responses. Use the institution-issued Participant Information Sheet for the full consent and withdrawal terms.

> **Status:** synthetic/demo-only. The redesigned interface and additional instrument fields still require PI review and any necessary HREC amendment before live use. See [the protocol review](PROTOCOL_REVIEW_STATUS.md).

## Start the prototype

Python 3.10+ and `openpyxl` are required:

```powershell
python -m pip install -r requirements.txt
python run.py
```

Open `http://127.0.0.1:8766/`. On macOS or Linux, `sh START_MASUL_MAC_LINUX.sh` also starts the app. The Windows Google Sheets launcher is `START_MASUL_GOOGLE_SHEETS.bat`. Without Google sync, the researcher-facing fallback file is `MASUL_Component2_DEMO_REVIEW_REQUIRED.xlsx` and is refreshed after each synthetic submission. A normalized SQLite file in `.tmp/` is used only as an internal working layer for reliable links, review status, and crash-safe export/sync regeneration; it is not the research deliverable.

## OpenAI chat and research data

Maya’s earlier story chats and the academic assistant use OpenAI with separate instructions. The default model is `gpt-4.1-mini`. If a request fails, participants can retry. The backend verifies submitted exchanges against signed model replies and discards the verification proofs before storage and export. Archived records retain their original provider and model labels.

Set `OPENAI_API_KEY` in the server environment to enable rate-limited live chat on the regular homepage. The normal link supports saving a synthetic session after both activities, one verified Activity 2 AI exchange and the final privacy checks. `MASUL_DEMO_PASSWORD` supports an optional private testing link with `#demo=YOUR_DEMO_CODE`. Set `MASUL_ADMIN_KEY` separately for the Researcher dashboard. [Render environment setup](DEPLOY_RENDER.md#use-openai-in-the-synthetic-demo)

**Study help** offers optional live chat from the landing screen through the results. The dialog explains that messages are sent to OpenAI for a reply. The conversation stays in page memory and is excluded from the MASUL research record. If a reply fails, the panel keeps the message available for retry. Activity 2’s required academic exchange takes place in the **AI assistant** tab of its workspace. **Finish & Exit** opens the final consent form for research submission.

After both reflections, the final consent pop-up offers participants the choice to share their research responses. Selecting **Save research responses** starts the submission before the fictional campus portal and celebration. The research save status and anonymous reference remain visible through the ending and exit. With Google Sheets sync enabled, the save is confirmed only when the receiver reads back the expected records. Temporary failures can be retried using the same session, and the server retries pending records while its database remains available.

Activity 2 in the synthetic demo opens at the library table with Maya’s draft for the same assignment question as Activity 1. A short help pop-up introduces the AI assistant the first time it opens. Maya asks about advice, disclosure and reasoning. The server accepts clear short yes/no answers and recognizable advice directly. OpenAI can interpret other screened replies to decide whether Maya should clarify or continue. If OpenAI is unavailable, local rules choose the next question. Maya asks at most one follow-up per question and then moves on. Reflection becomes available after all three questions. Submitted dialogue appears in `04_AI_Turns` with `conversation_kind` set to `scenario_dialogue`. The wording of Maya’s questions is fixed and stored as `scenario_prompt`. `03_Decisions` links recorded answers to their source turns and records deliberate switches to the AI chat tab. Unclear replies remain visible in the dialogue. The academic chat and four protocol reflections retain their own records.

OpenAI research analysis and summary generation are disabled for all records. The Researcher dashboard provides local review of archived summaries and exports the collected records.

## Researcher dashboard

Select **Researcher** in the footer. The dashboard provides:

- session/activity completion, prompt, follow-up, real/scripted AI, and review counts;
- inspection of decisions, individual turns, task responses, exact reflections, summaries, and quality warnings;
- audited approve, edit and reject controls for archived AI summaries, with links to their supporting records;
- audited accept, edit and reject controls for provisional research codes;
- privacy/inclusion review for each anonymous session;
- complete and review-approved-only Excel exports.

The review-approved export includes only sessions marked `privacy_review_status=approved` and `exclusion_status=included`. It shows researcher-approved or edited findings in the evidence summary fields. Dashboard and export routes require the configured `MASUL_ADMIN_KEY`.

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

In the detailed Excel workbook, `08_AI_Summaries` retains archived findings, their record IDs and the researcher's reviewed versions alongside local descriptive counts and phrase-overlap metadata. [Research data model](RESEARCH_DATA_MODEL.md#summary-constraints)

For a command-line export:

```powershell
python run.py --export
python run.py --export --approved-only
python run.py --export --study-tabs
```

The complete and review-approved workbooks open on the two researcher tabs. Use Excel's **Unhide** command to access the twelve detailed worksheets. `--study-tabs` produces `MASUL_Component2_Study_Tabs.xlsx` with just the two researcher tabs. Filter by `Student Number` to follow a session across both activities, and hover over any reflection heading to read the exact question. The anonymous labels in Excel use the local dataset's session order. Google Sheets keeps the labels assigned in that spreadsheet, including when older sessions are no longer on Render. Use the hidden `Session Code` column for cross-file linking. Timestamps display in UTC and original stamps are preserved in hidden columns. Tool counts reflect recorded switches. Draft text appears on Activity 1 chat checkpoints when snapshot collection is enabled and the participant opted in.

## Google Sheets deployment sync

The deployed app syncs two research tabs into the existing spreadsheet `1h6K6n9vm7XbAgxk3l-DzM4uty0bknCwVYHkQcuOYe8g`. **Student Activity Records** contains assignments and four reflections per activity. **AI Conversations & Actions** contains academic chat, choices, tool switches, writing checkpoints and submission events. [Existing Sheet migration and backup steps](deployment/README.md)

1. Open the target Google Sheet and choose **Extensions > Apps Script**.
2. Paste the complete contents of `deployment/MASUL_Google_Sheets_Webhook.gs` into the Apps Script editor.
3. In **Project Settings > Script Properties**, create `MASUL_WEBHOOK_SECRET` with a random value of at least 24 characters. Do not put it in source control or frontend JavaScript.
4. For the existing web app, choose **Deploy > Manage deployments**, edit it, and deploy a new version using the existing `/exec` URL. Execute as the Sheet owner under an access policy allowed by the university.
5. Add these private server environment variables to the deployment platform, then restart the app:

```powershell
$env:MASUL_GOOGLE_SHEETS_ENABLED='1'
$env:MASUL_GOOGLE_SHEETS_ID='1h6K6n9vm7XbAgxk3l-DzM4uty0bknCwVYHkQcuOYe8g'
$env:MASUL_GOOGLE_SHEETS_WEBHOOK_URL='https://script.google.com/macros/s/YOUR_DEPLOYMENT/exec'
$env:MASUL_GOOGLE_SHEETS_SECRET='the-same-24-plus-character-secret'
python run.py
```

For local Windows testing, after completing steps 1–4, double-click `START_MASUL_GOOGLE_SHEETS.bat`. It securely prompts for the `/exec` URL and Script Property secret, keeps the secret only in the running process, and starts the app with Google sync enabled. Running plain `py run.py` intentionally starts without Google sync unless the environment variables are already configured.

On the first two-tab sync, the receiver backs up the entire spreadsheet in its original Drive folder before writing the new tabs. Later submissions update rows by stable record ID. If Google is temporarily unavailable, the normalized record remains available for retry through **Researcher → Retry Google Sheets sync**.

Do not enable this for live participants unless the PI/HREC and university approve the Google Workspace account, Sheet access, retention, withdrawal, and storage workflow. A personal Google account is not approved research storage merely because the integration works.

## Data and privacy behavior

- The activities record written responses, reflections, academic choices and academic chat turns. The current `tool_switch_count` counts direct switches between the workspace’s Document and AI chat tabs. New research events have UTC timestamps. Older rows retain their original values. Optional Activity 1 text snapshots require the server permission flag and separate consent, and are captured at prompt send and reply arrival. The snapshots are excluded from OpenAI requests.
- Each conversation turn is stored separately in chronological order; prompt-response pairs are derived during export.
- Task responses, decisions, observed actions, and self-reports are separate. A selected verification/editing option is never treated as proof that the action occurred.
- Final observed chatbot use is based on actual saved student prompts. If a participant initially selects independent work and later sends a prompt, the normalized route is `initial_independent_then_chatbot` and the final status is `chatbot_used`.
- Identifier-like email, URL, student-number, and phone patterns are redacted and flagged. Automated screening is not a guarantee of anonymity; manual review is mandatory.
- Raw de-identified submissions are immutable and hashed. Reviewed coding/status fields live in separate tables with an audit trail.
- Original instrumental cues follow dawn, the café, the journey to campus, Maya’s deadline reveal, the second message and the completed story. During academic choices, writing, chat and reflections, only a quiet room tone plays, with additional ducking while the assistant replies. Audio starts on entering the story, crossfades over 1.5 seconds and stays local to the browser. Reduced-motion mode softens the mix and omits pulses, piano attacks and effects. [Audio provenance](static/assets/AUDIO_LICENSES.md) · [Image provenance](static/assets/IMAGE_ASSETS.md).

See [RESEARCH_DATA_MODEL.md](RESEARCH_DATA_MODEL.md) for the schema/coding contract and [PROTOCOL_REVIEW_STATUS.md](PROTOCOL_REVIEW_STATUS.md) for the outstanding protocol verification gate.

## Deployment

The current Python/SQLite application is prepared for a **Render Web Service with a persistent disk**. See [DEPLOY_RENDER.md](DEPLOY_RENDER.md) for the exact Blueprint steps, secret values and post-deployment checks. Vercel and Cloudflare Workers are not drop-in targets for this version because their local filesystems are ephemeral; Cloudflare also requires a Worker/D1 architecture instead of this long-running Python server.

## Synthetic-only guard

Keep `MASUL_APPROVED=0`. The server rejects live research mode. A real study deployment requires its own university-approved storage and AI-processing arrangements.

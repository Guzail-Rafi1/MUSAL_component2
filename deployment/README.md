# Update the existing MASUL Google Sheet

The active destination is spreadsheet `1h6K6n9vm7XbAgxk3l-DzM4uty0bknCwVYHkQcuOYe8g`. The researcher layout uses the existing spreadsheet, webhook URL and shared secret.

1. Open **Extensions → Apps Script** in the linked Sheet. Replace the webhook code with `MASUL_Google_Sheets_Webhook.gs` and save it.
2. Run **prepareMasulBackup** from the script editor as the owner. Authorize Drive access if Google prompts you. Open the backup URL from the execution log and verify the copy. This is a fresh backup for the researcher layout, tracked under `MASUL_RESEARCH_LAYOUT_BACKUP_ID`. It goes into the original spreadsheet's Drive folder, which must be approved for MASUL data. The first authenticated sync also requires this backup before changing any tabs.
3. Open **Deploy → Manage deployments**, edit the existing web app, choose **New version**, and deploy it. Use the owner as the execution identity and the permitted web app access policy. Editing this deployment keeps the `/exec` URL. Keep the existing `MASUL_WEBHOOK_SECRET` Script Property and its matching Render value.
4. In MASUL, open **Researcher → Retry Google Sheets sync** with the researcher key. The layout update can migrate the records already in Google Sheets even when Render has no local sessions. Confirm the two-tab receipt and check both tabs for the `Student Number` column. Then submit one fictional demo session and confirm its new rows appear in the same spreadsheet.

The save-verification update also requires redeploying the existing Apps Script web app. The updated receiver reads the written rows again and returns their verified IDs and actual Sheet session counts. Researcher reports those counts separately from the server database count. An older receiver's write receipt is displayed as unverified until the update is deployed. Keep the existing deployment URL and shared secret.

## Keep a separate copy of synthetic submissions

1. Create a dedicated folder in an authorized Google Drive for the synthetic study. Set **General access** to **Restricted** and grant access to the deploying account and the authorized study team. Copy the folder ID from the URL.
2. Open **Extensions → Apps Script → Project Settings → Script properties**. Add `MASUL_RECOVERY_FOLDER_ID` with the Drive folder ID. Paste the updated webhook and redeploy the existing web app as above.
3. In **Researcher**, run **Retry Google Sheets sync** and check for **Drive backup is active**. Submit one labeled synthetic test and verify its two activity rows in Sheets and matching JSON file in the restricted folder.

The receiver stores a screened, consented demo submission in the restricted folder before updating its Sheet rows. If the Sheet update fails after the copy is written, participants can keep the anonymous save reference. **Retry Google Sheets sync** replays pending copies even when the Render database is empty. The Sheet owner can also run **recoverMasulBackups** directly from the Apps Script editor to replay pending copies. Verified copies stay in Drive under the study’s retention schedule. The folder also needs the study team’s normal withdrawal and retention procedures. Keep the folder setting unset for deployments without an authorized recovery location.

The update reformats the two existing tabs in place and retains rows even when Render only sends a new session. Repeat syncs match stable record IDs. If the earlier numbered legacy tabs are still present, their applicable rows are imported and those tabs are hidden after both research tabs are written. The backup includes every original tab.

**Student Activity Records** has one row per activity, the final written answer and all four protocol reflections. Hover over a reflection heading for the exact question. **AI Conversations & Actions** lists messages as Student, AI Chatbot or Maya, alongside decisions, tool switches, writing checkpoints and submissions. Filter by Student Number across both tabs. These sequential numbers are assigned to anonymous sessions, and the Sheet keeps each label on later syncs. Original IDs and timestamps are available in the hidden columns on the right. Visible timestamps use UTC. Word counts describe observed draft states.

Draft snapshot text is disabled by default. After approval, set `MASUL_DRAFT_SNAPSHOTS_ENABLED=1` for authorized synthetic testing and collect the separate participant opt-in. Activity 1 snapshots are withheld when identifier screening flags the text. Snapshots are separate research records outside the OpenAI requests.

For local testing, keep the existing `/exec` URL and enter the matching secret when launching `START_MASUL_GOOGLE_SHEETS.bat`. Use a separate approved synthetic setup for tests that write data.

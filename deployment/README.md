# Update the existing MASUL Google Sheet

The active destination is spreadsheet `1h6K6n9vm7XbAgxk3l-DzM4uty0bknCwVYHkQcuOYe8g`. The two-tab webhook uses the same spreadsheet ID and shared secret.

1. Open **Extensions → Apps Script** in the linked Sheet. Replace the webhook code with `MASUL_Google_Sheets_Webhook.gs` and save it.
2. Run **prepareMasulBackup** from the script editor as the owner. Authorize Drive access if Google prompts you. Verify the backup URL in the execution log. The copy goes into the original spreadsheet's Drive folder, which must be approved for MASUL data. An authenticated sync also creates the backup if it has yet to be created.
3. Open **Deploy → Manage deployments**, edit the existing web app, choose **New version**, and deploy it. Use the owner as the execution identity and the permitted web app access policy. Editing this deployment keeps the `/exec` URL. Keep the existing `MASUL_WEBHOOK_SECRET` Script Property and its matching Render value.
4. In MASUL, open **Researcher → Retry Google Sheets sync** with the researcher key. The migration can use the records already in Google Sheets when Render has no local sessions. Confirm the receipt for the two tabs. Then submit one fictional demo session and confirm its rows appear in the same spreadsheet.

The first successful sync carries existing activities, decisions, conversations, assignments and reflections into the two new tabs. The full pre-migration copy includes all original tabs and is recorded in `MASUL_TWO_TAB_BACKUP_ID`. The script removes the 12 legacy MASUL tabs after both replacement tabs have been written. Other worksheet tabs are preserved. Retry updates match stable record IDs, so existing rows survive when the server sends only a new session.

**Student Activity Records** has one row per activity, the separate final response and all four protocol reflections. **AI Conversations & Actions** has academic chat turns, scenario dialogue, choices, workspace switches, writing and chat checkpoints, and final submission events. Word counts describe observed draft states, and the export has no AI-authorship percentage.

Draft snapshot text is disabled by default. After approval, set `MASUL_DRAFT_SNAPSHOTS_ENABLED=1` for authorized synthetic testing and collect the separate participant opt-in. Activity 1 snapshots are withheld when identifier screening flags the text. Snapshots are separate research records outside the OpenAI requests.

For local testing, keep the existing `/exec` URL and enter the matching secret when launching `START_MASUL_GOOGLE_SHEETS.bat`. Use a separate approved synthetic setup for tests that write data.

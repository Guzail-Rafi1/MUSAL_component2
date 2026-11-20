# Connect MASUL to the target Google Sheet

The app is prepared for spreadsheet `1WfTkbz-3W6qvc_mY_BPFhAMYZ557e7Du`, but Google must authorize a receiver before the server can write to it.

1. In the target Sheet, open **Extensions > Apps Script**.
2. Replace the editor contents with `MASUL_Google_Sheets_Webhook.gs` from this folder.
3. Open **Project Settings > Script Properties** and add:
   - Property: `MASUL_WEBHOOK_SECRET`
   - Value: a private random string of at least 24 characters
4. Select **Deploy > New deployment > Web app**.
5. Run as the Sheet owner and use the access policy approved for the research deployment.
6. Copy the `/exec` deployment URL.
7. Put the URL and matching secret in the server environment as described in the main `README.md`; never add either value to `static/` or commit the secret.

For local Windows testing, return to the project folder and run `START_MASUL_GOOGLE_SHEETS.bat`. The current `/exec` deployment URL is already configured in that launcher; enter only the matching Script Property secret when prompted. A successful startup prints `Google Sheets sync: enabled`.

The receiver creates or refreshes these tabs only:

`01_Sessions`, `02_Activities`, `03_Decisions`, `04_AI_Turns`, `05_Prompt_Response_Pairs`, `06_Task_Responses`, `07_Reflections`, `08_AI_Summaries`, `09_Research_Coding`, `10_Data_Quality`, `11_Data_Dictionary`, and `12_Overview`.

Each update is a complete normalized snapshot, so retrying does not duplicate participant rows. The receiver does not delete unrelated Sheet tabs.

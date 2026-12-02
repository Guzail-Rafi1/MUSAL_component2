# Deploy MASUL Component 2 on Render

## Recommendation

Use a **Render Web Service with a persistent disk** for the current Python application. Do not deploy this version to Vercel or Cloudflare Workers: their function/Worker filesystems are temporary, and Cloudflare would additionally require converting the server to a Worker handler and the SQLite layer to D1 or another durable database.

This configuration is for **synthetic/demo testing only**. Do not collect live research data until the PI/HREC and university have approved the fields, Google Workspace destination, hosting region, access, retention, withdrawal and AI-processing arrangements.

## Before deploying

Confirm the Apps Script project contains `deployment/MASUL_Google_Sheets_Webhook.gs`, has a Script Property named `MASUL_WEBHOOK_SECRET`, and is deployed as a web app that the Render server is permitted to call.

Create two different private values:

- `MASUL_GOOGLE_SHEETS_SECRET`: exactly the same 24+ character value stored in the Apps Script `MASUL_WEBHOOK_SECRET` property.
- `MASUL_ADMIN_KEY`: a different strong value used to protect the Researcher dashboard and exports.

Never commit either value to GitHub.

## Deploy from the Blueprint

1. Sign in to Render and connect the GitHub account that owns `Guzail-Rafi1/MUSAL_component2`.
2. Select **New > Blueprint**.
3. Choose the `MUSAL_component2` repository. Render detects `render.yaml`.
4. During the initial Blueprint form, enter the secret values for `MASUL_ADMIN_KEY`, `MASUL_GOOGLE_SHEETS_SECRET`, `OPENAI_API_KEY` and `MASUL_DEMO_PASSWORD`.
5. Confirm the service uses the **Frankfurt** region, paid `0.5c-512mb` compute plan and the 1 GB persistent disk mounted at `/var/data`. A free service cannot attach the disk and is not safe for this SQLite snapshot workflow. Frankfurt is selected only for the nearby synthetic demo; the university must approve the region before any live research collection.
6. Apply the Blueprint and wait for the health check at `/api/status` to pass.
7. Open the private synthetic demo link described below and complete one synthetic session.
8. Confirm the linked Google workbook contains **Student Activity Records** and **AI Conversations & Actions**. [Existing Sheet migration](deployment/README.md)
9. Open **Researcher**, enter `MASUL_ADMIN_KEY`, and confirm the synthetic session appears.

## Values already supplied by `render.yaml`

| Variable | Value/purpose |
|---|---|
| `MASUL_HOST` | `0.0.0.0` so Render can reach the server |
| `PORT` | Supplied automatically by Render |
| `MASUL_DATA_DIR` | `/var/data`, the persistent disk |
| `MASUL_APPROVED` | `0`; keeps the public deployment explicitly synthetic/demo-only |
| `MASUL_GOOGLE_SHEETS_ENABLED` | `1` |
| `MASUL_GOOGLE_SHEETS_ID` | `1h6K6n9vm7XbAgxk3l-DzM4uty0bknCwVYHkQcuOYe8g` |
| `MASUL_GOOGLE_SHEETS_WEBHOOK_URL` | The configured Apps Script `/exec` deployment |

## Values you must enter in Render

| Variable | What to enter |
|---|---|
| `MASUL_GOOGLE_SHEETS_SECRET` | The exact value of the Apps Script `MASUL_WEBHOOK_SECRET` Script Property |
| `MASUL_ADMIN_KEY` | A separate strong private password for the Researcher dashboard |

### Use OpenAI in the synthetic demo

Open your existing **MUSAL_component2** service, then choose **Environment → Add Environment Variable**. Set all of these values before you choose **Save and deploy**.

| Variable | Value |
|---|---|
| `OPENAI_API_KEY` | A fresh API key created in your OpenAI project |
| `MASUL_DEMO_PASSWORD` | A separate, randomly generated invite code of at least 16 characters. Use Render’s **Generate** button or keep your existing value. |
| `MASUL_APPROVED` | `0` |

The regular HTTPS site link opens the public story preview with rate-limited live chat and synthetic submission. Saving requires both completed activities, a verified Activity 2 AI exchange and the final privacy checks. For optional private testing access, append `#demo=YOUR_DEMO_CODE` to the homepage URL using `MASUL_DEMO_PASSWORD`. The browser removes the code from the address bar after opening the private link.

Try a fictional message to Maya and a fictional prompt in each activity. Use `MASUL_ADMIN_KEY` separately to open the Researcher dashboard.

The demo uses `gpt-4.1-mini` for the academic assistant, optional Study help and Maya’s story chats. Study help stays outside the research record. Activity 1 sends chat messages and uses a separate task-response field for the submitted document. For Activity 2 follow-ups, OpenAI receives only the fictional question text. OpenAI research analysis is disabled, including when a legacy `MASUL_ANALYSIS_ENABLED` value is present in Render. Use this configuration for synthetic testing only. The API key belongs in Render’s server environment. [OpenAI key safety](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety) · [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data)

For OpenAI, `/api/status` reports `model_connection: configured` after the server loads the settings. An actual chat reply confirms access. If the chat returns an error, the Render logs report the upstream HTTP status without the key or message. HTTP `401` usually indicates an invalid key. HTTP `429` can indicate depleted quota or a request limit.

## After deployment

- If Apps Script returns HTTP 401 or 403 to Render, open **Extensions → Apps Script → Deploy → Manage deployments**. Edit the web app to execute as the deploying account and allow anonymous access, shown as **Anyone**, if your Workspace permits it. The receiver still requires the configured shared secret. Keep the spreadsheet itself private. If the `/exec` URL changes, update `MASUL_GOOGLE_SHEETS_WEBHOOK_URL` in Render.
- In **Researcher**, enter the researcher key and select **Retry Google Sheets sync** to sync sessions already received by the server. The count is confirmed by the Apps Script receiver.
- Keep only one service instance while using the attached SQLite disk.
- Do not share the Researcher key with participants.
- Test synthetic records before any study use.
- A future approved deployment should replace the demo disk/Google setup with the university-approved durable database and AI endpoint specified by the approved data-management plan.

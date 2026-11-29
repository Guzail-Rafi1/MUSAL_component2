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
4. During the initial Blueprint form, enter the two secret values requested for `MASUL_ADMIN_KEY` and `MASUL_GOOGLE_SHEETS_SECRET`.
5. Confirm the service uses the **Frankfurt** region, paid `0.5c-512mb` compute plan and the 1 GB persistent disk mounted at `/var/data`. A free service cannot attach the disk and is not safe for this SQLite snapshot workflow. Frankfurt is selected only for the nearby synthetic demo; the university must approve the region before any live research collection.
6. Apply the Blueprint and wait for the health check at `/api/status` to pass.
7. Open the generated `https://...onrender.com` URL and complete one synthetic session.
8. Confirm the Google workbook contains the normalized `01_Sessions` through `12_Overview` tabs.
9. Open **Researcher**, enter `MASUL_ADMIN_KEY`, and confirm the synthetic session appears.

## Values already supplied by `render.yaml`

| Variable | Value/purpose |
|---|---|
| `MASUL_HOST` | `0.0.0.0` so Render can reach the server |
| `PORT` | Supplied automatically by Render |
| `MASUL_DATA_DIR` | `/var/data`, the persistent disk |
| `MASUL_APPROVED` | `0`; keeps the public deployment explicitly synthetic/demo-only |
| `MASUL_ANALYSIS_ENABLED` | `0`; automated research summaries remain off pending approval |
| `MASUL_GOOGLE_SHEETS_ENABLED` | `1` |
| `MASUL_GOOGLE_SHEETS_ID` | `1WfTkbz-3W6qvc_mY_BPFhAMYZ557e7Du` |
| `MASUL_GOOGLE_SHEETS_WEBHOOK_URL` | The configured Apps Script `/exec` deployment |

## Values you must enter in Render

| Variable | What to enter |
|---|---|
| `MASUL_GOOGLE_SHEETS_SECRET` | The exact value of the Apps Script `MASUL_WEBHOOK_SECRET` Script Property |
| `MASUL_ADMIN_KEY` | A separate strong private password for the Researcher dashboard |

### Use OpenAI in the private synthetic demo

Open your existing **MUSAL_component2** service, then choose **Environment → Add Environment Variable**. Set all of these values before you choose **Save and deploy**.

| Variable | Value |
|---|---|
| `MASUL_CHAT_PROVIDER` | `openai` |
| `OPENAI_API_KEY` | A fresh API key created in your OpenAI project |
| `MASUL_DEMO_PASSWORD` | A separate, randomly generated invite code of at least 16 characters. Use Render’s **Generate** button or keep your existing value. |
| `MASUL_APPROVED` | `0` |

The regular HTTPS site link opens the public story preview. For live chat and demo submissions, append `#demo=YOUR_DEMO_CODE` to the homepage URL. Replace `YOUR_DEMO_CODE` with the value of `MASUL_DEMO_PASSWORD`. Keep the full link private. The browser removes the code from the address bar after opening the link and grants access for 24 hours. Open the original private link again when access expires.

Try a fictional message to Maya and a fictional prompt in each activity. Use `MASUL_ADMIN_KEY` separately to open the Researcher dashboard.

The demo uses `gpt-4.1-mini` for both chats. OpenAI receives the fictional conversation and any Activity 1 draft context shared with the assistant. Use this configuration for synthetic testing only. The API key belongs in Render’s server environment. Keep it out of Git, browser code and shared messages. [OpenAI key safety](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety) · [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data)

For OpenAI, `/api/status` reports `model_connection: configured` after the server loads the settings. An actual chat reply confirms access. If the chat returns an error, the Render logs report the upstream HTTP status without the key or message. HTTP `401` usually indicates an invalid key. HTTP `429` can indicate depleted quota or a request limit.

### Connect a private Ollama service

Open the MASUL service in Render and select **Environment**. Add these values, then choose **Save and deploy**:

| Variable | Value |
|---|---|
| `MASUL_OLLAMA_URL` | The base URL of your authorized private Ollama server as seen by Render, including `http://` or `https://`. Leave out `/api/chat`. |
| `MASUL_OLLAMA_MODEL` | The exact model name installed on that server, for example `qwen2.5:3b`. |

Open `/api/status` on the deployed site. A `model_connection` of `ready` means Render sees the selected installed model. `render_loopback` means it cannot reach Ollama at the hosting instance’s loopback address. `model_missing` means the server answered but lacks that model. `unreachable` means the configured server did not respond as expected. Then send a fictional test message to confirm generation.

If Ollama runs only on your PC, use the local MASUL demo there. A Render service cannot reach your PC by setting its environment variable to `127.0.0.1`. Synthetic demo players can complete both activities without chat. Approved research sessions require live replies in both activities, using university-approved storage and processing.

## After deployment

- Keep only one service instance while using the attached SQLite disk.
- Do not share the Researcher key with participants.
- Test synthetic records before any study use.
- A future approved deployment should replace the demo disk/Google setup with the university-approved durable database and AI endpoint specified by the approved data-management plan.

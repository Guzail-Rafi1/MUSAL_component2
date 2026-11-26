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

Approved mode requires university-approved storage and processing. For a hosted demo with working chat, configure `MASUL_OLLAMA_URL` to an authorized private Ollama endpoint reachable by the Render server, and set `MASUL_OLLAMA_MODEL` to its installed local Qwen model. A hosted service’s loopback address refers to the hosting instance. The story can open with the model offline, but the two activities require genuine replies and cannot be submitted until the model is available.

## After deployment

- Keep only one service instance while using the attached SQLite disk.
- Do not share the Researcher key with participants.
- Test synthetic records before any study use.
- A future approved deployment should replace the demo disk/Google setup with the university-approved durable database and AI endpoint specified by the approved data-management plan.

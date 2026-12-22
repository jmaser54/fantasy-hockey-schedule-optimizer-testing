# Independent scheduler (Cloudflare Worker, Free plan)

GitHub's own cron starts only some of its slots, so this Worker is a second clock. It only asks GitHub to run `refresh-data.yml` and, on its own cron, the read-only `freshness-monitor.yml`; collection, reconciliation, validation and publishing stay in the Testing workflow. Not part of the website.

| Cron (UTC) | What it does |
|---|---|
| `17 2,8,14,20 * * *` | `POST workflow_dispatch` for `refresh-data.yml` on `main`. HTTP 204 = **accepted**, not completed. |
| `47 2,8,14,20 * * *` | 30 minutes later: looks for a refresh run since the dispatch. A run exists and succeeded → `verify_ok`; queued/running → `verify_pending`; none → one recovery dispatch; finished without success → `verify_failed` (error, no re-dispatch, last published snapshot kept). |
| `7,37 * * * *` | `POST workflow_dispatch` for `freshness-monitor.yml` on `main` (2026-12-22). The workflow name is fixed in the code, so this cron cannot start a refresh. No `:47`-style check: a missed slot is followed by the next one 30 minutes later. |

Failures throw, so Cloudflare shows the cron invocation as an error; every outcome is also one JSON log line (`dispatch_accepted`, `dispatch_failed`, `verify_ok|pending|failed|missing|unavailable`). Duplicates are harmless: the workflow serializes in its concurrency group and publishes only a snapshot that passes its gates. The refresh's GitHub crons stay as backups; the monitor has no GitHub cron, so the Worker is its only clock.

`.github/workflows/notify-live.yml` (Testing, non-fatal, separate workflow) can ask Live to run `sync-snapshot.yml`, but since 2026-12-16 only when run manually (run id + typed confirmation); it no longer runs after a refresh. It does nothing until the `LIVE_DISPATCH_TOKEN` secret exists. Live's sync is still a dry run.

Free plan fit (Cloudflare docs, checked 2026-12-05): 100,000 requests/day, 10 ms CPU per cron run (waiting on `fetch` is not CPU), 50 subrequests per invocation, 5 cron triggers per account, 15 min wall time for scheduled runs. This uses 3 cron triggers, 56 invocations a day and at most about 6 subrequests per invocation.

## One-time setup

### 1. GitHub tokens (fine-grained personal access tokens)
Create both at GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens**. Never paste them into chat, code or config.

| Token | Resource owner / repositories | Permission | Expiry | Goes in |
|---|---|---|---|---|
| `playoff-planner-scheduler-testing` | `jmaser54` → **Only select repositories** → `fantasy-hockey-schedule-optimizer-testing` | Repository permissions → **Actions: Read and write** (Metadata: Read is added automatically). Nothing else. | 1 year (max); put the date in a calendar | Cloudflare Worker secret `GITHUB_TOKEN` |
| `playoff-planner-notify-live` | `jmaser54` → **Only select repositories** → `fantasy-hockey-schedule-optimizer` | **Actions: Read and write**, nothing else | 1 year | Testing repository secret `LIVE_DISPATCH_TOKEN` (Settings → Secrets and variables → Actions → New repository secret) |

Two tokens, each limited to one repository, so neither can reach both. A GitHub App would avoid expiry and personal ownership, but needs a private key and JWT signing in the Worker; fine-grained tokens are the simpler choice and can be swapped for an App later without touching the rest.

### 2. Cloudflare
1. Create a free account at <https://dash.cloudflare.com/sign-up> (no payment method needed for Workers Free).
2. Install and log in locally (your machine, not this repo): `npx wrangler login`.
3. From the repository root: `npx wrangler secret put GITHUB_TOKEN --config workers/scheduler/wrangler.toml` and paste the Testing token when prompted. (This creates the Worker if it doesn't exist yet; wrangler may ask to confirm.)
4. `npx wrangler deploy --config workers/scheduler/wrangler.toml`. (With an API token that cannot list memberships, set `CLOUDFLARE_ACCOUNT_ID` too.)
5. In the dashboard: Workers & Pages → `playoff-planner-scheduler` → **Settings → Triggers** should list all three crons; **Observability → Logs** shows the JSON lines.

### 3. Verify
- Wait for the next `:17` slot (02:17, 08:17, 14:17 or 20:17 UTC). Cloudflare Logs should show `dispatch_accepted`.
- In GitHub → Testing → Actions → "Refresh NHL data", a `workflow_dispatch` run should appear within a minute and complete. **That run, not the log line, is the proof of a refresh.**
- At `:47` the Worker logs `verify_ok` (or `verify_pending` while it is still running). `verify_failed` means the run finished red, for example a data safeguard held the publication; open the run URL in the log.
- "Notify Live" no longer runs by itself after a publish (manual only since 2026-12-16), so no Live run should appear from a refresh.

## Limitations
- A 204 only means GitHub accepted the request. Workflow results are read from the workflow runs.
- Cloudflare cron can also be late by minutes and has no delivery guarantee; for the refresh, the `:47` check and the GitHub crons are the backups. The monitor has none: if the Worker or its token stops, the monitor stops too, and only the absence of runs shows it.
- Tokens expire (≤1 year). An expired token shows up as `dispatch_failed` (auth) in Cloudflare Logs and a "Live not notified" warning in Testing.
- Cloudflare Free has no built-in alert e-mail for failed cron invocations; failures are visible in the dashboard and in GitHub's failed-run e-mails when the workflow itself fails.

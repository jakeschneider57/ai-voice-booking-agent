# n8n Upgrade Runbook

Prompted by n8n advisory **GHSA-vhf8-cg2h-cg3p** (expression-sandbox prototype pollution). The instance was several releases behind because Docker never re-pulls `:latest` on its own.

## Before

1. Read the release notes and check every workflow for deprecated nodes or behavior changes (especially across major versions).
2. Pick a low-traffic window. No outbound dialing during the upgrade.
3. Run a manual backup (`./backup.sh`). Confirm both files exist and aren't empty.
4. Confirm `N8N_ENCRYPTION_KEY` is backed up somewhere other than the server.

## Upgrade

```bash
cd /opt/n8n
# set N8N_VERSION in .env to the target release
docker compose pull
docker compose down
docker compose up -d
docker compose exec n8n n8n --version
```

## Verify

1. The editor loads and credentials decrypt (open one credential).
2. All production workflows are still **active**.
3. Smoke-test each webhook with `curl` against a sandbox deal, not "Execute step".
4. Make one end-to-end test call to an allowlisted number.
5. Watch the executions list for errors over the next hour.

## Roll back

`docker compose down`, set the previous `N8N_VERSION`, restore the Postgres dump if the schema was migrated, then `docker compose up -d`.

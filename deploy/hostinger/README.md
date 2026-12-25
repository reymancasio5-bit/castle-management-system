# Release Castle on Hostinger

The repository owner can open [Deploy to Hostinger VPS](https://github.com/reymancasio5-bit/castle-management-system/actions/workflows/deploy.yml), select **Run workflow**, keep **main**, and click **Run workflow**. A push alone does not update the VPS. Check the commit first. This releases the current version of `main`.

Wait for **Check Castle**, **Back up, migrate and deploy**, and **Verify the live website** to turn green. Open [Castle](https://castle.srv2303194.hstgr.cloud), sign in and check the feature that changed. App replacement may briefly interrupt requests. A repeat run of an already healthy revision skips the database and app changes.

## Connect Airtable and n8n

The release applies migrations 016 and 017 and includes the importable n8n workflow. Migration 017 removes the integration's default specialist while keeping existing listing assignments, webhook keys and delivery receipts. After deployment, follow [Airtable intake setup](../airtable/README.md). The webhook credentials are managed in Castle, Airtable and n8n. No additional GitHub or Compose secrets are required.

## Configure OpenAI

Castle reads a Docker secret from `/run/secrets/openai_api_key` in the web container. Keep the actual key on the VPS only. The release workflow sends a commit ID to the server and needs no additional GitHub secret. The migration container reads `/docker/castle/.env`, so keep the AI credential out of that file as well.

1. Create a dedicated Castle project key on the [OpenAI API keys page](https://platform.openai.com/api-keys). Restrict it to creating Responses with access to GPT-5.4 mini. Set usage alerts and rotate it if disclosed. Review [OpenAI's key safety practices](https://help.openai.com/en/articles/5112595-best-practices-for-api-key-safety).
2. In Hostinger open **VPS → Manage → Overview → Web Console**. Sign in as root. Wait for any deployment to finish.
3. Open [setup-openai.sh](setup-openai.sh), copy the complete file, paste it into the root Bash terminal and press Enter. Alternatively transfer the file without editing it and run `bash setup-openai.sh`. Wait until **Paste your OpenAI project key here** appears. Paste the full new secret only at this hidden prompt and press Enter. The script makes one small billable Responses API request using the production model and no Castle data. It replaces the key and briefly recreates the web container only after a successful response.
4. Once the AI changes are on `main`, run **Deploy to Hostinger VPS** as usual. Future releases reuse the secret. To rotate it, repeat step 3 with a new key, verify it works and revoke the old key. A repeat deployment of the same commit alone does not reload credentials.
5. Sign in with Assistant access. Ask a question with the sparkle button beside Messages and open an active listing with Onboarding Team access. Both actions use the OpenAI API and may incur charges. A configuration or provider error is displayed without a made-up response.
6. To test file analysis, open **Files** on a test listing. Attach a TXT file containing a fictional decision such as “The owner approved two parking spaces. Confirm the key pickup time on Friday.” Select **Analyze with AI**. Verify that the result identifies the parking decision and the outstanding pickup time. The selected file and listing status summary go to OpenAI for this request.

The helper creates a directory accessible only to root at `/etc/castle-secrets` and a mode 0400 file named `openai_api_key` readable by the container's web user. It adds a [Compose secret](https://docs.docker.com/compose/how-tos/use-secrets/) in `/docker/castle/docker-compose.override.yml`, checks the combined configuration, and uses the release lock. Keep the VPS, Docker administrator accounts and backups private. Anyone with root or Docker control could still read the secret.

If the test reports `401 invalid_api_key`, create a new secret in the intended OpenAI project and rerun the helper with the entire value. An existing key's masked display, its name and its ID are not usable secrets. Leave off quotes, variable names and the Bearer prefix. Revoke the old key after verifying the replacement. A readable file alone does not prove that OpenAI accepted the key. See [OpenAI API errors](https://developers.openai.com/api/docs/guides/error-codes).

If there is already a custom Compose override, the helper stops before requesting a key. Have a VPS administrator merge the following into the existing configuration, install the secret at the same protected path with the web user's numeric UID and mode 0400, and recreate only `web`. Preserve the existing release image line. Never paste the key into YAML or display the full resolved Compose configuration.

```yaml
services:
  web:
    secrets:
      - openai_api_key
secrets:
  openai_api_key:
    file: /etc/castle-secrets/openai_api_key
```

## Before releasing

- Work from the current main branch. Keep credentials, real records, and database backups out of this public repository.
- For database changes, add a new numbered SQL file under `db/migrations`. Keep existing files unchanged. The migration runner checks their contents and applies pending files in a transaction.
- Keep migrations compatible with the previous app. For a column replacement, add the new column first, transition reads and writes, and remove the old column in a later release after confirming the old app no longer needs it.
- Use the VPS as the source of live records. Never upload a local development database as part of a release.

## Failure and recovery

If the backup fails, migrations do not run. A failed migration aborts the release. If a candidate fails the on-server health checks, Castle tries the previous application image and checks it again. Committed database changes remain in place. A failure only in the final external verification job needs review because the release may already be live.

An administrator can inspect `/var/lib/castle-release/last-release.log` and the current container status in `/docker/castle`. The previous Compose settings are saved in `/var/lib/castle-release/previous.yml`. To roll back a code change through GitHub, revert it while retaining applied migration files, test the fix, merge to main and release again. Restoring a database backup requires a separate decision because it can overwrite newer work.

Pre-release backups are private PostgreSQL archives under `/root/castle-backups`. The service reads each archive back before applying migrations. These backups are on the same VPS. Monitor free space, retain independent off-server backups, and test restoration separately.

## Docker storage

After a new version passes container and website checks, the installed release service records the active revision and the last two distinct successful revisions in `/var/lib/castle-release/healthy-revisions`. It holds the same deployment lock during cleanup. Repeated releases of an already healthy version and failed deployments skip cleanup. A maintenance warning leaves the healthy app running and records details in the private release log.

Image removal waits for three protected image IDs. If the history file is missing, the service rebuilds it from successful releases. It only removes older `castle-workspace` tags with full commit hashes, without forcing removal. Tags sharing a protected image and images referenced by running or stopped containers are skipped. Missing rollback images, a failed health check or a mismatch with Compose stops cleanup.

Successful releases also trim unused Docker build cache with a 4 GB retention target. The default builder is shared across the VPS, so a later build may need to download dependencies again. This does not prune containers, volumes, database backups or images from other repositories. To review usage, run `docker system df` and `df -h /`. Docker can count shared layers in several categories. Use the filesystem change to measure actual savings.

## Administration

Only the release job uses the `castle-production` environment, restricted to main. Its three secrets hold the host, pinned SSH host identity and dedicated key. The VPS account can invoke only the installed release command. It has no Docker group membership. The server independently checks the exact commit against GitHub's public main branch before building and again before taking the backup. Making the repo private will require separate read-only fetch access.

The server runs administrator-installed copies of `command.sh` at `/usr/local/bin/castle-deploy-only`, `release.py` at `/usr/local/sbin/castle-release`, and the Dockerfile, source manifest and `scripts/check-castle-release.mjs` in `/etc/castle-release`. Changes to these installed controls require separate administrator review and installation. Normal app updates use the source paths in `build-context.txt`. The GitHub check runs the version of the smoke test in the selected commit.

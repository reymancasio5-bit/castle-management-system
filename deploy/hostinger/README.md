# Release Castle on Hostinger

The repository owner can open [Deploy to Hostinger VPS](https://github.com/reymancasio5-bit/castle-management-system/actions/workflows/deploy.yml), select **Run workflow**, keep **main**, and click **Run workflow**. A push alone does not update the VPS. Check the commit first. This releases the current version of `main`.

Wait for **Check Castle**, **Back up, migrate and deploy**, and **Verify the live website** to turn green. Open [Castle](https://castle.srv2303194.hstgr.cloud), sign in and check the feature that changed. App replacement may briefly interrupt requests. A repeat run of an already healthy revision skips the database and app changes.

## Before releasing

- Work from the current main branch. Keep credentials, real records, and database backups out of this public repository.
- For database changes, add a new numbered SQL file under `db/migrations`. Keep existing files unchanged. The migration runner checks their contents and applies pending files in a transaction.
- Keep migrations compatible with the previous app. For a column replacement, add the new column first, transition reads and writes, and remove the old column in a later release after confirming the old app no longer needs it.
- Use the VPS as the source of live records. Never upload a local development database as part of a release.

## Failure and recovery

If the backup fails, migrations do not run. A failed migration aborts the release. If a candidate fails the on-server health checks, Castle tries the previous application image and checks it again. Committed database changes remain in place. A failure only in the final external verification job needs review because the release may already be live.

An administrator can inspect `/var/lib/castle-release/last-release.log` and the current container status in `/docker/castle`. The previous Compose settings are saved in `/var/lib/castle-release/previous.yml`. To roll back a code change through GitHub, revert it while retaining applied migration files, test the fix, merge to main and release again. Restoring a database backup requires a separate decision because it can overwrite newer work.

Pre-release backups are private PostgreSQL archives under `/root/castle-backups`. The service reads each archive back before applying migrations. These backups are on the same VPS. Monitor free space, retain independent off-server backups, and test restoration separately.

## Administration

Only the release job uses the `castle-production` environment, restricted to main. Its three secrets hold the host, pinned SSH host identity and dedicated key. The VPS account can invoke only the installed release command. It has no Docker group membership. The server independently checks the exact commit against GitHub's public main branch before building and again before taking the backup. Making the repo private will require separate read-only fetch access.

The server runs administrator-installed copies of `command.sh` at `/usr/local/bin/castle-deploy-only`, `release.py` at `/usr/local/sbin/castle-release`, and the Dockerfile, source manifest and `scripts/check-castle-release.mjs` in `/etc/castle-release`. Changes to these installed controls require separate administrator review and installation. Normal app updates use the source paths in `build-context.txt`. The GitHub check runs the version of the smoke test in the selected commit.

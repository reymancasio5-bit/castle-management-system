#!/usr/bin/python3 -I
"""Administrator-installed release service. Only a commit ID comes from SSH."""
import datetime
import fcntl
import os
from pathlib import Path
import re
import signal
import subprocess
import sys
import tempfile
import traceback

APP = Path("/docker/castle")
CONFIG = Path("/etc/castle-release")
STATE = Path("/var/lib/castle-release")
BACKUPS = Path("/root/castle-backups")
COMPOSE = APP / "docker-compose.yml"
REPO = "https://github.com/reymancasio5-bit/castle-management-system.git"
PG = "postgresql-og82-postgresql-1"
NETWORK = "postgresql-og82_default"
TAG = "castle-workspace:"
ENV = {"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "HOME": "/root",
       "GIT_TERMINAL_PROMPT": "0", "COMPOSE_INTERACTIVE_NO_CLI": "1"}


def report(message):
    try:
        print(message, flush=True)
    except BrokenPipeError:
        # A disconnected Actions runner must not stop recovery.
        sys.stdout = open(os.devnull, "w")


def run(*args, timeout=90, stdin=subprocess.DEVNULL, stdout=None):
    result = subprocess.run(args, check=True, cwd=APP, env=ENV, timeout=timeout,
                            stdin=stdin, stdout=stdout or subprocess.PIPE, stderr=sys.stderr)
    if stdout is None:
        return result.stdout.decode().strip()


def atomic_write(path, content):
    temp = path.with_suffix(".new")
    temp.write_text(content)
    os.replace(temp, path)


def fetch_source(revision, staging):
    repo = staging / "repo.git"
    run("git", "init", "--bare", "--quiet", repo)
    git = ("git", "--git-dir", repo)
    run(*git, "fetch", "--quiet", "--no-tags", "--depth=1", REPO, "refs/heads/main")
    if run(*git, "rev-parse", "FETCH_HEAD") != revision:
        raise ValueError("Superseded revision")
    paths = (CONFIG / "build-context.txt").read_text().splitlines()
    tree = run(*git, "ls-tree", "-r", revision, "--", *paths)
    if not tree or any(not row.startswith(("100644 blob ", "100755 blob ")) for row in tree.splitlines()):
        raise ValueError("Expected ordinary source files")
    context = staging / "build"
    context.mkdir()
    archive = staging / "source.tar"
    run(*git, "archive", "--format=tar", "--output", archive, revision, "--", *paths)
    run("tar", "--extract", "--no-same-owner", "--file", archive, "--directory", context)
    run("chmod", "-R", "u=rwX,go=rX", context)
    return context


def backup(revision):
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    path = BACKUPS / f"release-{stamp}-{revision[:12]}.dump"
    partial = path.with_suffix(".partial")
    try:
        with partial.open("xb") as output:
            run("docker", "exec", PG, "pg_dump", "-w", "-Fc", "--no-owner", "--no-privileges",
                "-U", "castle_app", "-d", "castle_workspace", stdout=output, timeout=300)
            os.fsync(output.fileno())
        with partial.open("rb") as source:
            run("docker", "exec", "-i", PG, "pg_restore", "--exit-on-error", "-f", "/dev/null",
                stdin=source, timeout=300)
        os.replace(partial, path)
    finally:
        partial.unlink(missing_ok=True)


def activate(config):
    atomic_write(COMPOSE, config)
    run("docker", "compose", "up", "-d", "--no-deps", "--no-build", "--pull", "never",
        "--wait", "--wait-timeout", "100", "web", timeout=140)
    # Use the admin-installed check for both the new app and any recovery.
    with (CONFIG / "check-castle-release.mjs").open("rb") as check:
        run("docker", "exec", "-i", "castle-web-1", "node", "--input-type=module",
            stdin=check, stdout=sys.stderr, timeout=95)


def maintain_storage(revision, previous, *, reclaim=False):
    """Run under deploy.lock after health checks. Preserve two successful rollbacks."""
    history = STATE / "healthy-revisions"
    known = history.read_text().splitlines() if history.exists() else []
    if (not re.fullmatch("[0-9a-f]{40}", revision) or len(known) > 3 or
            any(not re.fullmatch("[0-9a-f]{7,40}", tag) for tag in [previous, *known])):
        raise ValueError("Invalid Castle release history")

    images = {}
    listing = run("docker", "image", "ls", "--no-trunc", "--format",
                  "{{.Repository}}:{{.Tag}} {{.ID}}", "castle-workspace")
    for line in listing.splitlines():
        match = re.fullmatch(r"castle-workspace:([0-9a-f]{7,40}) (sha256:[0-9a-f]{64})", line)
        if match:
            images[match[1]] = match[2]

    def verify_live():
        configured = re.findall(r"^    image: castle-workspace:([0-9a-f]{7,40})$",
                                COMPOSE.read_text(), re.M)
        live = run("docker", "inspect", "-f",
                   "{{.State.Health.Status}} {{.Config.Image}} {{.Image}}", "castle-web-1")
        if (configured != [revision] or revision not in images or
                live != f"healthy {TAG}{revision} {images[revision]}"):
            raise RuntimeError("Castle health or live image changed, skipping cleanup")

    verify_live()
    # Docker creation times include failed candidates and do not reflect rollbacks.
    keep = list(dict.fromkeys([revision, previous, *known]))[:3]
    if any(tag not in images for tag in keep):
        raise RuntimeError("Missing rollback image, skipping cleanup")
    atomic_write(history, "".join(tag + "\n" for tag in keep))
    protected = {images[tag] for tag in keep}
    removed = 0
    if len(protected) == 3:
        for tag, image_id in images.items():
            if len(tag) != 40 or image_id in protected:
                continue
            if run("docker", "ps", "-aq", "--filter", "ancestor=" + image_id):
                continue
            verify_live()
            run("docker", "image", "rm", "--no-prune", TAG + tag)
            removed += 1
    verify_live()
    # This affects the default builder's unused cache only. No container/volume pruning.
    limit = () if reclaim else ("--keep-storage", "4GB")
    run("docker", "builder", "prune", "--all", "--force", *limit, timeout=240)
    report(f"Castle maintenance removed {removed} old image tag(s) and trimmed build cache.")


def deploy(revision, staging):
    before = COMPOSE.read_text()
    old = re.findall(r"^    image: castle-workspace:([0-9a-f]{7,40})$", before, re.M)
    if len(old) != 1 or run("docker", "inspect", "castle-web-1", "-f", "{{.Config.Image}}") != TAG + old[0]:
        raise RuntimeError("Unexpected live configuration")
    report("Confirming the requested commit is the current main branch.")
    context = fetch_source(revision, staging)
    if old[0] == revision:
        if run("docker", "inspect", "castle-web-1", "-f", "{{.State.Health.Status}}") != "healthy":
            raise RuntimeError("Current release is not healthy")
        report("This revision is already healthy. No database or application changes.")
        return
    report("Building the candidate while the current application stays online.")
    run("docker", "build", "-f", CONFIG / "Dockerfile", "-t", TAG + revision, context,
        timeout=720, stdout=sys.stderr)
    if run("git", "ls-remote", "--exit-code", REPO, "refs/heads/main").split()[0] != revision:
        raise RuntimeError("Main changed during build")
    report("Backing up Castle and reading back the archive.")
    backup(revision)
    report("Backup verified. Applying pending Castle migrations.")
    migration = "castle-migrate-" + staging.name
    try:
        run("docker", "run", "--rm", "--name", migration, "--network", NETWORK,
            "--env-file", APP / ".env", "--cap-drop=ALL", "--security-opt=no-new-privileges",
            TAG + revision, "node", "scripts/migrate.mjs", stdout=sys.stderr, timeout=180)
    except subprocess.TimeoutExpired:
        run("docker", "stop", "-t", "10", migration)
        raise
    if COMPOSE.read_text() != before:
        raise RuntimeError("Configuration changed during release")
    atomic_write(STATE / "previous.yml", before)
    report("Starting the candidate and checking its health.")
    try:
        activate(before.replace(TAG + old[0], TAG + revision, 1))
    except Exception:
        report("Candidate failed. Attempting to restore the previous app without overwriting data.")
        activate(before)
        report("Previous app is healthy. Committed database migrations remain applied.")
        raise
    report("Castle is healthy at " + revision)
    try:
        maintain_storage(revision, old[0])
    except Exception:
        # Maintenance must never cause a rollback or invalidate a successful deployment.
        traceback.print_exc(file=sys.stderr)
        report("Storage maintenance incomplete. Review the private release log.")


def main():
    os.umask(0o077)
    signal.signal(signal.SIGHUP, signal.SIG_IGN)
    revision = sys.stdin.readline(42).rstrip("\n")
    if not re.fullmatch("[a-f0-9]{40}", revision):
        return 64
    with (STATE / "deploy.lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with (STATE / "last-release.log").open("w") as log:
            # Keep server diagnostics and migration errors out of public Actions logs.
            try:
                sys.stderr = log
                with tempfile.TemporaryDirectory(dir=STATE) as directory:
                    deploy(revision, Path(directory))
            except Exception:
                traceback.print_exc(file=log)
                report("Release stopped. The VPS administrator can review the private release log.")
                return 1
            finally:
                sys.stderr = sys.__stderr__
    return 0


if __name__ == "__main__":
    sys.exit(main())

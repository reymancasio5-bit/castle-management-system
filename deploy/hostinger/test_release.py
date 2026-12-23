"""Exercise release ordering and recovery without a Docker daemon or a database."""
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import release


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.sha = "a" * 40
        self.config = self.root / "docker-compose.yml"
        self.old = "services:\n  web:\n    image: castle-workspace:1234567\n"
        self.config.write_text(self.old)
        self.steps = []
        self.failure = None
        self.activate = Mock()
        overrides = patch.multiple(
            release, STATE=self.root, COMPOSE=self.config, report=Mock(),
            run=self.run_command, backup=lambda _: self.step("backup"),
            activate=self.activate, fetch_source=lambda *args: self.root,
        )
        overrides.start()
        self.addCleanup(overrides.stop)

    def step(self, name):
        self.steps.append(name)
        if self.failure == name:
            raise subprocess.CalledProcessError(1, name)

    def run_command(self, program, action, *args, **kwargs):
        if (program, action) == ("docker", "inspect"):
            return "castle-workspace:1234567"
        if (program, action) == ("git", "ls-remote"):
            return self.sha + "\trefs/heads/main"
        if (program, action) == ("docker", "build"):
            return self.step("build")
        if (program, action) == ("docker", "run"):
            self.assertEqual(args[-1], "scripts/migrate.mjs")
            return self.step("migrate")
        self.fail("Unexpected command")

    def test_build_backup_migrate_in_order(self):
        release.deploy(self.sha, self.root)
        self.assertEqual(self.steps, ["build", "backup", "migrate"])
        self.activate.assert_called_once_with(self.old.replace("1234567", self.sha))
        self.assertEqual((self.root / "previous.yml").read_text(), self.old)

    def test_backup_failure_protects_live_data(self):
        self.failure = "backup"
        with self.assertRaises(subprocess.CalledProcessError):
            release.deploy(self.sha, self.root)
        self.assertEqual(self.steps, ["build", "backup"])
        self.activate.assert_not_called()

    def test_failed_migration_leaves_live_app_running(self):
        self.failure = "migrate"
        with self.assertRaises(subprocess.CalledProcessError):
            release.deploy(self.sha, self.root)
        self.activate.assert_not_called()

    def test_failed_health_check_reactivates_previous_image_only(self):
        self.activate.side_effect = [RuntimeError("unhealthy"), None]
        with self.assertRaisesRegex(RuntimeError, "unhealthy"):
            release.deploy(self.sha, self.root)
        self.assertEqual(self.activate.call_count, 2)
        self.activate.assert_called_with(self.old)
        self.assertEqual(self.steps, ["build", "backup", "migrate"])


if __name__ == "__main__":
    unittest.main()

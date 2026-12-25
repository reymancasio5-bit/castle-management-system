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
        self.activate = Mock(side_effect=lambda _: self.step("activate"))
        self.maintenance = Mock(side_effect=lambda *_: self.step("maintenance"))
        overrides = patch.multiple(
            release, STATE=self.root, COMPOSE=self.config, report=Mock(),
            run=self.run_command, backup=lambda _: self.step("backup"),
            activate=self.activate, maintain_storage=self.maintenance, fetch_source=lambda *args: self.root,
        )
        overrides.start()
        self.addCleanup(overrides.stop)

    def step(self, name):
        self.steps.append(name)
        if self.failure == name:
            raise subprocess.CalledProcessError(1, name)

    def run_command(self, program, action, *args, **kwargs):
        if (program, action) == ("docker", "inspect"):
            if args[-1] == "{{.State.Health.Status}}":
                return "healthy"
            return "castle-workspace:1234567"
        if (program, action) == ("git", "ls-remote"):
            return self.sha + "\trefs/heads/main"
        if (program, action) == ("docker", "build"):
            return self.step("build")
        if (program, action) == ("docker", "run"):
            self.assertEqual(args[-1], "scripts/migrate.mjs")
            return self.step("migrate")
        self.fail("Unexpected command")

    def test_maintenance_follows_successful_activation(self):
        release.deploy(self.sha, self.root)
        self.assertEqual(self.steps, ["build", "backup", "migrate", "activate", "maintenance"])
        self.activate.assert_called_once_with(self.old.replace("1234567", self.sha))
        self.maintenance.assert_called_once_with(self.sha, "1234567")
        self.assertEqual((self.root / "previous.yml").read_text(), self.old)

    def test_maintenance_failure_does_not_roll_back_a_healthy_release(self):
        self.failure = "maintenance"
        with patch.object(release.traceback, "print_exc") as log:
            release.deploy(self.sha, self.root)
        log.assert_called_once()
        self.maintenance.assert_called_once()
        self.activate.assert_called_once_with(self.old.replace("1234567", self.sha))

    def test_repeated_release_does_not_run_maintenance(self):
        release.deploy("1234567", self.root)
        self.assertEqual(self.steps, [])
        self.maintenance.assert_not_called()

    def test_backup_failure_protects_live_data(self):
        self.failure = "backup"
        with self.assertRaises(subprocess.CalledProcessError):
            release.deploy(self.sha, self.root)
        self.assertEqual(self.steps, ["build", "backup"])
        self.activate.assert_not_called()
        self.maintenance.assert_not_called()

    def test_failed_migration_leaves_live_app_running(self):
        self.failure = "migrate"
        with self.assertRaises(subprocess.CalledProcessError):
            release.deploy(self.sha, self.root)
        self.activate.assert_not_called()
        self.maintenance.assert_not_called()

    def test_failed_health_check_reactivates_previous_image_only(self):
        self.activate.side_effect = [RuntimeError("unhealthy"), None]
        with self.assertRaisesRegex(RuntimeError, "unhealthy"):
            release.deploy(self.sha, self.root)
        self.assertEqual(self.activate.call_count, 2)
        self.activate.assert_called_with(self.old)
        self.assertEqual(self.steps, ["build", "backup", "migrate"])
        self.maintenance.assert_not_called()


class StorageTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        root = Path(directory.name)
        self.history = root / "healthy-revisions"
        self.compose = root / "docker-compose.yml"
        self.current, self.previous, self.rollback, self.old = (digit * 40 for digit in "abcd")
        self.images = {release.TAG + digit * 40: "sha256:" + digit * 64 for digit in "abcd"}
        self.in_use = set()
        self.removed = []
        self.prunes = []
        self.set_live(self.current)
        overrides = patch.multiple(release, run=self.run_command, report=Mock(), STATE=root, COMPOSE=self.compose)
        overrides.start()
        self.addCleanup(overrides.stop)

    def set_live(self, revision):
        tag = release.TAG + revision
        self.compose.write_text(f"services:\n  web:\n    image: {tag}\n")
        self.live = f"healthy {tag} {self.images[tag]}"

    def record(self, *revisions):
        self.history.write_text("".join(revision + "\n" for revision in revisions), encoding="ascii")

    def run_command(self, program, *args, **kwargs):
        self.assertEqual(program, "docker")
        if args == ("inspect", "-f", "{{.State.Health.Status}} {{.Config.Image}} {{.Image}}", "castle-web-1"):
            return self.live
        if args == ("image", "ls", "--no-trunc", "--format", "{{.Repository}}:{{.Tag}} {{.ID}}", "castle-workspace"):
            return "\n".join(f"{name} {image}" for name, image in self.images.items())
        if args[:3] == ("ps", "-aq", "--filter"):
            self.assertEqual(len(args), 4)
            self.assertIn(args[3], {"ancestor=" + image for image in self.images.values()})
            return "5a92f8046c18" if args[3].removeprefix("ancestor=") in self.in_use else ""
        if args[:3] == ("image", "rm", "--no-prune"):
            self.assertEqual(len(args), 4)
            self.removed.append(args[3])
            return ""
        if args[:4] == ("builder", "prune", "--all", "--force"):
            self.prunes.append(args[4:])
            return ""
        self.fail(f"Unexpected Docker command {args}")

    def test_only_unreferenced_old_castle_images_are_removed(self):
        self.record(self.previous, self.rollback, self.old)
        self.images[release.TAG + "e" * 40] = self.images[release.TAG + self.rollback]
        self.images[release.TAG + "f" * 40] = "sha256:" + "f" * 64
        self.in_use.add(self.images[release.TAG + "f" * 40])
        self.images["other:" + "1" * 40] = "sha256:" + "1" * 64
        self.images[release.TAG + "latest"] = "sha256:" + "2" * 64
        self.images[release.TAG + "1234567"] = "sha256:" + "3" * 64
        release.maintain_storage(self.current, self.previous)
        self.assertEqual(self.removed, [release.TAG + self.old])
        self.assertEqual(self.prunes, [("--keep-storage", "4GB")])
        self.assertEqual(self.history.read_text().splitlines(), [self.current, self.previous, self.rollback])

    def test_initial_release_waits_for_two_known_rollback_versions(self):
        release.maintain_storage(self.current, self.previous)
        self.assertEqual(self.history.read_text().splitlines(), [self.current, self.previous])
        self.assertEqual(self.removed, [])

    def test_return_to_prior_release_preserves_two_distinct_rollbacks(self):
        self.record(self.previous, self.current, self.rollback)
        release.maintain_storage(self.current, self.previous, reclaim=True)
        self.assertEqual(self.history.read_text().splitlines(), [self.current, self.previous, self.rollback])
        self.assertEqual(self.removed, [release.TAG + self.old])
        self.assertEqual(self.prunes, [()])

    def test_invalid_history_stops_cleanup(self):
        self.record(self.previous, "invalid-tag", self.rollback)
        with self.assertRaises(ValueError):
            release.maintain_storage(self.current, self.previous)
        self.assertEqual(self.removed, [])
        self.assertEqual(self.prunes, [])

    def assert_cleanup_aborted(self):
        self.record(self.previous, self.rollback, self.old)
        with self.assertRaises(RuntimeError):
            release.maintain_storage(self.current, self.previous)
        self.assertEqual(self.removed, [])
        self.assertEqual(self.prunes, [])

    def test_missing_rollback_image_stops_removal(self):
        del self.images[release.TAG + self.rollback]
        self.assert_cleanup_aborted()

    def test_two_rollback_tags_for_one_image_are_insufficient(self):
        self.record(self.previous, self.rollback, self.old)
        self.images[release.TAG + self.rollback] = self.images[release.TAG + self.previous]
        release.maintain_storage(self.current, self.previous)
        self.assertEqual(self.removed, [])

    def test_unhealthy_container_stops_removal(self):
        self.live = self.live.replace("healthy", "unhealthy")
        self.assert_cleanup_aborted()

    def test_health_is_rechecked_before_deletion(self):
        def lose_health_after_container_check(*args, **kwargs):
            result = self.run_command(*args, **kwargs)
            if args[:2] == ("docker", "ps"):
                self.live = self.live.replace("healthy", "unhealthy")
            return result

        with patch.object(release, "run", lose_health_after_container_check):
            self.assert_cleanup_aborted()

    def test_mismatched_live_image_id_stops_removal(self):
        self.images[release.TAG + self.current] = "sha256:" + "0" * 64
        self.assert_cleanup_aborted()

    def test_mismatched_live_tag_stops_removal(self):
        self.live = self.live.replace(release.TAG + self.current, release.TAG + self.previous)
        self.assert_cleanup_aborted()

    def test_changed_compose_stops_removal(self):
        self.compose.write_text(self.compose.read_text().replace(self.current, self.old))
        self.assert_cleanup_aborted()


if __name__ == "__main__":
    unittest.main()

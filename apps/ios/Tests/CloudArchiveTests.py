"""Exercise Xcode Cloud archive settings without network, signing or real accounts."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest


class CloudArchiveTest(unittest.TestCase):
    def setUp(self):
        scratch = tempfile.TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name).resolve()
        ios = self.root / "apps" / "ios"
        ci = ios / "ci_scripts"
        ci.mkdir(parents=True)
        self.settings = ios / "Config" / "Local.xcconfig"
        self.settings.parent.mkdir()
        self.script = ci / "ci_pre_xcodebuild.sh"
        shutil.copy2(Path(__file__).resolve().parents[1] / "ci_scripts" / self.script.name, self.script)
        self.package = self.root / "package.json"
        self.package.write_text(json.dumps({"name": "adhx", "version": "3.1.4"}))
        self.env = {
            "PATH": "/usr/bin:/bin",
            "CI_XCODE_CLOUD": "TRUE",
            "CI_PRIMARY_REPOSITORY_PATH": str(self.root),
            "CI_XCODEBUILD_ACTION": "archive",
            "CI_START_CONDITION": "manual",
            "CI_XCODE_SCHEME": "ADHX Share",
            "CI_COMMIT": "a" * 40,
            "CI_BUILD_NUMBER": "23",
            "CI_BUNDLE_ID": "org.example.adhx",
            "CI_TEAM_ID": "EXAMPLE123",
            "ADHX_EXPECTED_BUNDLE_ID": "org.example.adhx",
            "ADHX_EXPECTED_TEAM": "EXAMPLE123",
            "ADHX_PRIVATE_PILOT": "yes",
            "ADHX_REVIEWED_COMMIT": "a" * 40,
            "ADHX_JOIN_HOST": "friends.example.org",
        }

    def invoke(self, **changes):
        return subprocess.run([self.script], cwd=self.script.parent, env={**self.env, **changes},
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True)

    def test_other_workflows_are_untouched(self):
        self.assertTrue(os.access(self.script, os.X_OK))
        del self.env["ADHX_PRIVATE_PILOT"]
        self.assertEqual(self.invoke(CI_XCODEBUILD_ACTION="test").returncode, 0)
        self.assertFalse(self.settings.exists())

    def test_manual_archive_sets_both_targets(self):
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stdout)
        self.assertEqual(self.settings.read_text().splitlines(), [
            "DEVELOPMENT_TEAM = EXAMPLE123", "ADHX_BUNDLE_PREFIX = org.example.adhx",
            "ADHX_JOIN_HOST = friends.example.org", "ADHX_TESTFLIGHT = YES",
            "MARKETING_VERSION = 3.1.4", "CURRENT_PROJECT_VERSION = 23",
        ])
        self.assertNotIn(self.env["ADHX_JOIN_HOST"], result.stdout)
        self.settings.unlink()
        self.assertEqual(self.invoke(CI_START_CONDITION="manual_rebuild", CI_BUILD_NUMBER="24").returncode, 0)
        self.assertIn("CURRENT_PROJECT_VERSION = 24\n", self.settings.read_text())

    def test_provider_uuid_is_verified_but_never_used_to_sign(self):
        provider = "ef39bd76-5149-43b9-9f3d-215ed8431337"
        self.env["CI_TEAM_ID"] = provider
        for expected in ("", "EXAMPLE123", "af39bd76-5149-43b9-9f3d-215ed8431337"):
            with self.subTest(expected=expected):
                result = self.invoke(ADHX_EXPECTED_PROVIDER=expected)
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn(provider, result.stdout)
                self.assertFalse(self.settings.exists())
        self.env["ADHX_EXPECTED_PROVIDER"] = provider.upper()
        for team in ("", provider, "EXAMPLE123\nFLAG = YES"):
            with self.subTest(team=team):
                self.assertNotEqual(self.invoke(ADHX_EXPECTED_TEAM=team).returncode, 0)
                self.assertFalse(self.settings.exists())
        result = self.invoke()
        self.assertEqual(result.returncode, 0, result.stdout)
        content = self.settings.read_text()
        self.assertIn("DEVELOPMENT_TEAM = EXAMPLE123\n", content)
        self.assertNotIn(provider, content.lower())

    def test_unsafe_inputs_fail_before_writing(self):
        cases = [
            {"CI_XCODE_CLOUD": "FALSE"}, {"CI_START_CONDITION": "push"}, {"CI_TAG": "v3.1.4"},
            {"CI_PULL_REQUEST_NUMBER": "1"}, {"CI_XCODEBUILD_ACTION": "build"},
            {"CI_XCODE_SCHEME": "ADHX Device Driver"}, {"CI_TEAM_ID": "OTHER12345"},
            {"CI_TEAM_ID": "", "ADHX_EXPECTED_PROVIDER": ""},
            {"CI_TEAM_ID": "fake-provider", "ADHX_EXPECTED_PROVIDER": "fake-provider"},
            {"CI_TEAM_ID": "OTHER12345", "ADHX_EXPECTED_PROVIDER": "OTHER12345"},
            {"CI_BUNDLE_ID": "org.example.other"}, {"ADHX_REVIEWED_COMMIT": "b" * 40},
            {"CI_COMMIT": "", "ADHX_REVIEWED_COMMIT": ""}, {"CI_BUILD_NUMBER": "-1"},
            {"ADHX_JOIN_HOST": "https://friends.example.org/invite/secret"},
            {"ADHX_JOIN_HOST": "friends.example.org\nSETTING = YES"},
            {"ADHX_JOIN_HOST": "127.0.0.1"}, {"ADHX_JOIN_HOST": ""},
            {"CI_PRIMARY_REPOSITORY_PATH": str(self.root.parent)},
        ]
        for changes in cases:
            with self.subTest(changes=changes):
                result = self.invoke(**changes)
                self.assertNotEqual(result.returncode, 0)
                self.assertNotIn("/invite/", result.stdout)
                self.assertFalse(self.settings.exists())
        self.package.write_text(json.dumps({"name": "adhx", "version": "1.2.3-beta"}))
        self.assertNotEqual(self.invoke().returncode, 0)
        self.assertFalse(self.settings.exists())

    def test_does_not_overwrite_local_signing(self):
        self.settings.write_text("preserve")
        self.assertNotEqual(self.invoke().returncode, 0)
        self.assertEqual(self.settings.read_text(), "preserve")
        self.settings.unlink()
        self.settings.symlink_to(self.package)
        self.assertNotEqual(self.invoke().returncode, 0)
        self.assertEqual(json.loads(self.package.read_text())["name"], "adhx")


if __name__ == "__main__":
    unittest.main()

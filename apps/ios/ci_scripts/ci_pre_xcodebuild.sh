#!/bin/sh
# Optional manual TestFlight archive. Xcode Cloud supplies signing and the build number.
set -eu
[ "${ADHX_PRIVATE_PILOT:-}" = yes ] || exit 0

umask 077
exec /usr/bin/python3 - <<'PY'
import json
import os
from pathlib import Path
import re

env = os.environ

def require(condition, message):
    if not condition:
        raise SystemExit("ADHX archive stopped. " + message)

require(env.get("CI_XCODE_CLOUD", "").lower() in ("true", "1"), "Use Xcode Cloud.")
require(env.get("CI_START_CONDITION") in ("manual", "manual_rebuild")
        and not env.get("CI_PULL_REQUEST_NUMBER") and not env.get("CI_TAG"),
        "Start manually from the reviewed branch.")
require(env.get("CI_XCODEBUILD_ACTION") == "archive"
        and env.get("CI_XCODE_SCHEME") == "ADHX Share", "Archive the ADHX Share scheme.")

# Xcode Cloud can identify the App Store Connect provider by UUID in CI_TEAM_ID.
# DEVELOPMENT_TEAM must always be the ten-character signing team ID.
team = env.get("ADHX_EXPECTED_TEAM", "")
require(re.fullmatch(r"[A-Z0-9]{10}", team), "Check the signing team ID.")
cloud_team = env.get("CI_TEAM_ID", "")
if cloud_team != team:
    require(re.fullmatch(r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}", cloud_team.lower())
            and cloud_team.lower() == env.get("ADHX_EXPECTED_PROVIDER", "").lower(),
            "Check the Xcode Cloud team and App Store Connect provider.")
bundle = env.get("CI_BUNDLE_ID", "")
require(re.fullmatch(r"[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+", bundle)
        and bundle == env.get("ADHX_EXPECTED_BUNDLE_ID"), "Check the app record.")
commit = env.get("CI_COMMIT", "")
require(re.fullmatch(r"[0-9a-f]{40}", commit) and commit == env.get("ADHX_REVIEWED_COMMIT"),
        "Check the reviewed commit.")
build = env.get("CI_BUILD_NUMBER", "")
require(re.fullmatch(r"[1-9][0-9]{0,8}", build), "Check the build number.")

host = env.get("ADHX_JOIN_HOST", "")
label = r"[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?"
require(len(host) <= 253 and "." in host and re.search("[A-Za-z]", host.split(".")[-1])
        and all(re.fullmatch(label, part) for part in host.split(".")),
        "Specify just the public DNS name, without an invite or path.")

root = Path(env["CI_PRIMARY_REPOSITORY_PATH"]).resolve(strict=True)
ios = root / "apps" / "ios"
require(Path.cwd() == ios / "ci_scripts" and (ios / "Config").resolve() == ios / "Config",
        "Check the project path.")
package = json.loads((root / "package.json").read_text())
version = package.get("version", "")
require(package.get("name") == "adhx" and re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version),
        "Use a numbered ADHX version.")

# Both targets include these settings. Never replace a developer's own configuration.
config = ios / "Config" / "Local.xcconfig"
try:
    with config.open("x") as out:
        out.write(f"DEVELOPMENT_TEAM = {team}\nADHX_BUNDLE_PREFIX = {bundle}\n"
                  f"ADHX_JOIN_HOST = {host}\nADHX_TESTFLIGHT = YES\n"
                  f"MARKETING_VERSION = {version}\nCURRENT_PROJECT_VERSION = {build}\n")
except FileExistsError:
    raise SystemExit("ADHX archive stopped. A local configuration already exists.")
print("Prepared ADHX", version, "build", build, "for automatic signing.")
PY

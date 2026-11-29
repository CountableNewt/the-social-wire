#!/usr/bin/env bash
set -euo pipefail

repository_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$repository_root"

python3 scripts/ci/bootstrap-apple-dependencies.test.py
python3 scripts/ci/bootstrap-apple-dependencies.py

swift test --package-path apps/apple/Packages/ReadStateCore

# Select an installed iPhone runtime instead of pinning a device model that can
# disappear when the hosted macOS runner image changes.
simulator_id="$(xcrun simctl list devices available --json | python3 -c '
import json, re, sys
devices = json.load(sys.stdin)["devices"]
for runtime in sorted(devices, key=lambda value: tuple(map(int, re.findall(r"\d+", value))), reverse=True):
    if ".iOS-" not in runtime:
        continue
    for device in devices[runtime]:
        if device.get("isAvailable") and device["name"].startswith("iPhone"):
            print(device["udid"])
            sys.exit(0)
raise SystemExit("No available iPhone simulator")
')"

result_bundle_path="${RUNNER_TEMP:-/tmp}/social-wire-apple-tests.xcresult"

xcodebuild test \
  -project 'apps/apple/The Social Wire.xcodeproj' \
  -scheme SocialWire \
  -destination "platform=iOS Simulator,id=$simulator_id" \
  -destination-timeout 120 \
  -derivedDataPath "${RUNNER_TEMP:-/tmp}/social-wire-apple-derived" \
  -resultBundlePath "$result_bundle_path" \
  -only-testing:SocialWireTests \
  CODE_SIGNING_ALLOWED=NO

# Swift Testing can record asynchronous issues outside a test after xcodebuild
# reports exit zero. Require the result bundle itself to be clean.
xcrun xcresulttool get test-results summary --path "$result_bundle_path" --format json | python3 -c '
import json, sys
result = json.load(sys.stdin)
if result.get("result") != "Passed" or result.get("failedTests", 0) or result.get("totalTestCount", 0) < 1:
    raise SystemExit("Apple test result bundle did not pass: " + str(result.get("result")))
print("Apple test result bundle passed: " + str(result["totalTestCount"]) + " tests")
'

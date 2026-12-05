#!/usr/bin/env bash
set -euo pipefail
adb shell wm size 560x1000
adb shell wm density 140
adb shell input keyevent KEYCODE_WAKEUP
adb shell wm dismiss-keyguard
log="$(mktemp)"
trap 'rm -f "$log"' EXIT
if ! python3 test/android-notifications.py >"$log" 2>&1; then
  cat "$log"
  if [[ "${GITHUB_ACTIONS:-}" == true ]]; then
    details="$(tail -20 "$log" | sed -e 's/%/%25/g' -e 's/\r/%0D/g')"
    details="${details//$'\n'/%0A}"
    printf '::error title=Android notification check::%s\n' "$details"
  fi
  exit 1
fi
cat "$log"

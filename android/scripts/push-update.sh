#!/bin/zsh
# A small update, screens and texts only, to the phones that have the current app file: zsh scripts/push-update.sh "what changed"
# It adds 1 to the last number of the version (src/lib/version.ts; commit that file afterwards). Leave the version in app.json as it is. It stops when something native changed: then a new app file is needed (scripts/apk.sh).
set -e -o pipefail
cd ${0:a:h}/..
[ -n "$1" ] || { echo "say what changed"; exit 1; }
NOW=$(npx expo-updates runtimeversion:resolve --platform android 2>/dev/null | python3 -c 'import json,sys; print(json.load(sys.stdin)["runtimeVersion"])')
[ "$NOW" = "$(cat scripts/runtime.txt)" ] || { echo "native parts changed ($NOW): build a new app file"; exit 1; }
V=src/lib/version.ts; OLD=$(cat $V)
# not sent: the number goes back
trap '[ -n "$SENT" ] || print -r -- "$OLD" > $V' EXIT
python3 - <<'PY'
import json, re
p = "src/lib/version.ts"; s = open(p).read()
a, b, c = map(int, re.search(r'"(\d+)\.(\d+)\.(\d+)"', s).groups())
big = json.load(open("app.json"))["expo"]["version"]
assert big.rsplit(".", 1)[0] == f"{a}.{b}", f"app.json says {big}, version.ts {a}.{b}.{c}"
open(p, "w").write(re.sub(r'"\d+\.\d+\.\d+"', f'"{a}.{b}.{c + 1}"', s))
print(f"version {a}.{b}.{c + 1}")
PY
npx tsc --noEmit
rm -rf dist; npx expo export -p android --output-dir dist 2>&1 | tail -2
! grep -raqE '127\.0\.0\.1:8767|private_key' dist || { echo "a test address or a key in the bundle"; exit 1; }
npx eas-cli@latest update --channel production --environment production --platform android --input-dir dist --skip-bundler --message "$1" --non-interactive
SENT=1

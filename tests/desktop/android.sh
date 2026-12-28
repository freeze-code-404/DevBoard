#!/usr/bin/env bash
# Installs a real APK on the connected Android device through DevBoard's own API.
set -euo pipefail
apk=$(realpath "$1")
export DEVBOARD_DATA_DIR=$(mktemp -d)
api=http://127.0.0.1:47890/api
./target/debug/devboard-server &
server=$!
trap 'kill $server' EXIT
post() { curl -fsS -X POST -H 'Content-Type: application/json' -d "$2" "$api$1"; }
for _ in $(seq 20); do curl -fsS $api/health >/dev/null 2>&1 && break; sleep 1; done

serial=$(curl -fsS $api/devices | jq -er '.devices[0].serial')
curl -fsS $api/devices | jq -c '.devices[0]'
info=$(post /devices/inspect "$(jq -n --arg p "$apk" '{path:$p}')")
echo "$info" | jq -c '{target_type, detected_package}'
pkg=$(echo "$info" | jq -er '.detected_package')
post /devices/compatibility "$(jq -n --arg s "$serial" --arg p "$apk" '{serial:$s,target_path:$p}')" | jq -c .

task=$(post /devices/deploy "$(jq -n --arg s "$serial" --arg p "$apk" '{serial:$s,target_path:$p}')" | jq -er .task_id)
for _ in $(seq 90); do
  log=$(curl -fsS "$api/tasks/logs?id=$task")
  [ "$(echo "$log" | jq -r .task.status)" != running ] && break
  sleep 1
done
echo "$log" | jq -r '.lines[].text'
[ "$(echo "$log" | jq -r .task.status)" = exited ]

adb shell pm list packages | grep -q "package:$pkg"
sleep 3
adb shell pidof "$pkg" && echo "PASS $pkg installata e in esecuzione"
post /devices/screenshot "$(jq -n --arg s "$serial" '{serial:$s}')" | jq -c '{size_bytes}'
post /devices/packages/action "$(jq -n --arg s "$serial" --arg p "$pkg" '{serial:$s,package:$p,action:"uninstall"}')"
! adb shell pm list packages | grep -q "package:$pkg"
echo "PASS disinstallata"

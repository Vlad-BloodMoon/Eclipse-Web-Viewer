#!/usr/bin/env bash
# Update only the existing BloodMoon test pilot, from a verified CI archive.
# Do not change Apache, the allowed tester IP, credentials, Robust or regions.
set -Eeuo pipefail
umask 077
cd "$(dirname "$0")/.."
[[ $EUID -eq 0 && $# -eq 0 ]] || { echo "Usage: sudo bash deploy/update-bloodmoon-pilot.sh" >&2; exit 1; }
site=/var/www/BloodMoon/eclipse
gateway=/opt/eclipse-relay/gateway
unit=eclipse-relay.service
for d in "$site" "$gateway"; do [[ -d $d && ! -L $d ]] || { echo "Existing pilot missing: $d" >&2; exit 1; }; done
[[ -f /etc/apache2/eclipse-pilot.conf && -f /etc/eclipse-relay/relay.env ]] || exit 1
systemctl is-active --quiet "$unit"
for f in dist/index.html dist/viewer.mjs dist/assets.mjs dist/world-water.mjs dist/neighbor-terrain.mjs dist/neighbor-terrain-worker.mjs dist/grid-welcome.mjs dist/eclipse_core.wasm dist/j2k-codec.mjs dist/openjpeg-codec.mjs dist/openjpegwasm_decode.wasm gateway/gateway.py gateway/assets.py gateway/environment.py gateway/relay.py gateway/lludp.py gateway/regions.py gateway/event_queue.py gateway/neighbor_circuits.py; do [[ -s $f ]] || { echo "Missing or empty: $f" >&2; exit 1; }; done
exec 9>/run/lock/eclipse-pilot-update.lock
flock -n 9 || { echo "Another update is running" >&2; exit 1; }
backup=$(mktemp -d /var/backups/eclipse-pilot-XXXXXXXX)
webstage=$(mktemp -d /var/www/BloodMoon/.eclipse-update-XXXXXXXX)
gwstage=$(mktemp -d /opt/eclipse-relay/.update-XXXXXXXX)
swapped_web=0; swapped_gateway=0; stopping=0
rollback(){
    rc=$?
    trap - EXIT
    if (( rc != 0 )); then
        echo "Update failed; restoring previous pilot. Backup: $backup" >&2
        if (( stopping )); then systemctl stop "$unit" || true; fi
        if (( swapped_gateway )); then rm -rf -- "$gateway"; mv "$gwstage/old" "$gateway" || true; fi
        if (( swapped_web )); then rm -rf -- "$site"; mv "$webstage/old" "$site" || true; fi
        if (( stopping )); then systemctl start "$unit" || true; fi
        echo "Check systemctl status eclipse-relay.service if necessary." >&2
    fi
    # If rollback itself failed, keep the old directories for manual recovery.
    if [[ ! -e $webstage/old && ! -e $gwstage/old ]] || (( rc == 0 )); then
        rm -rf -- "$webstage" "$gwstage"
    fi
    exit "$rc"
}
trap rollback EXIT
cp -a "$site" "$backup/web"
cp -a "$gateway" "$backup/gateway"
mkdir "$webstage/new" "$gwstage/new"
cp -r dist/. "$webstage/new/"
find "$webstage/new" -type d -exec chmod 0755 {} +
find "$webstage/new" -type f -exec chmod 0644 {} +
chmod 0755 "$gwstage/new"
for f in gateway assets environment relay lludp regions event_queue neighbor_circuits; do install -m 0644 "gateway/$f.py" "$gwstage/new/$f.py"; done
python3 -m py_compile "$gwstage/new/"*.py
rm -rf "$gwstage/new/__pycache__"
stopping=1
systemctl stop "$unit"
mv "$site" "$webstage/old"; swapped_web=1
mv "$webstage/new" "$site"
mv "$gateway" "$gwstage/old"; swapped_gateway=1
mv "$gwstage/new" "$gateway"
systemctl start "$unit"
systemctl is-active --quiet "$unit"
curl --fail --silent --show-error --retry 5 --retry-connrefused --retry-delay 1 --max-time 10 --resolve bloodmoonpack.com:443:127.0.0.1 'https://bloodmoonpack.com/eclipse/api/config' | python3 -c 'import json,sys; j=json.load(sys.stdin); assert j["publicRelay"] and j["rawTextures"] and 1<=j["assetConcurrency"]<=10 and j["gateway"]=="world-alpha-23"; print("Eclipse HTTPS relay config OK (%s simultaneous transfers)" % j["assetConcurrency"])'
curl --fail --silent --show-error --max-time 10 --resolve bloodmoonpack.com:443:127.0.0.1 'https://bloodmoonpack.com/eclipse/' -o /dev/null
echo "Pilot updated: https://bloodmoonpack.com/eclipse/"
echo "Previous code backed up (root only): $backup"
echo "Reconnect in the browser. Actual grid rendering and cold-cache performance must still be measured."


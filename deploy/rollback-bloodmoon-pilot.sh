#!/usr/bin/env bash
# Restore only a previously backed-up Eclipse pilot; no changes to Apache/OpenSim.
set -Eeuo pipefail
umask 077
[[ $EUID -eq 0 && $# -eq 1 ]] || { echo "Usage: sudo bash deploy/rollback-bloodmoon-pilot.sh /var/backups/eclipse-pilot-XXXXXXXX" >&2; exit 1; }
backup=$(realpath -e -- "$1")
[[ $backup =~ ^/var/backups/eclipse-pilot-[A-Za-z0-9]+$ && ! -L $1 && $(stat -c %u "$backup") == 0 ]] || { echo "Invalid pilot backup" >&2; exit 1; }
site=/var/www/BloodMoon/eclipse
gateway=/opt/eclipse-relay/gateway
unit=eclipse-relay.service
for d in "$backup/web" "$backup/gateway" "$site" "$gateway"; do [[ -d $d && ! -L $d ]] || exit 1; done
[[ -s $backup/web/index.html && -s $backup/web/eclipse_core.wasm && -s $backup/gateway/gateway.py ]] || exit 1
[[ -f /etc/apache2/eclipse-pilot.conf && -f /etc/eclipse-relay/relay.env ]] || exit 1
expected=$(sed -n "s/^VERSION='\([A-Za-z0-9.-]*\)'$/\1/p" "$backup/gateway/gateway.py")
[[ $expected =~ ^world-alpha-[0-9]+$ ]] || exit 1
exec 9>/run/lock/eclipse-pilot-update.lock
flock -n 9 || { echo "Another update is running" >&2; exit 1; }
saved=$(mktemp -d /var/backups/eclipse-pilot-XXXXXXXX)
webstage=$(mktemp -d /var/www/BloodMoon/.eclipse-rollback-XXXXXXXX)
gwstage=$(mktemp -d /opt/eclipse-relay/.rollback-XXXXXXXX)
swapped_web=0; swapped_gateway=0; stopping=0
restore(){
    rc=$?
    trap - EXIT
    if (( rc != 0 )); then
        echo "Rollback failed; restoring code present before rollback. Backup: $saved" >&2
        if (( stopping )); then systemctl stop "$unit" || true; fi
        if (( swapped_gateway )); then rm -rf -- "$gateway"; mv "$gwstage/old" "$gateway" || true; fi
        if (( swapped_web )); then rm -rf -- "$site"; mv "$webstage/old" "$site" || true; fi
        if (( stopping )); then systemctl start "$unit" || true; fi
    fi
    if [[ ! -e $webstage/old && ! -e $gwstage/old ]] || (( rc == 0 )); then
        rm -rf -- "$webstage" "$gwstage"
    fi
    exit "$rc"
}
trap restore EXIT
cp -a "$site" "$saved/web"
cp -a "$gateway" "$saved/gateway"
cp -a "$backup/web" "$webstage/new"
cp -a "$backup/gateway" "$gwstage/new"
python3 -m py_compile "$gwstage/new/"*.py
stopping=1
systemctl stop "$unit"
mv "$site" "$webstage/old"; swapped_web=1
mv "$webstage/new" "$site"
mv "$gateway" "$gwstage/old"; swapped_gateway=1
mv "$gwstage/new" "$gateway"
systemctl start "$unit"
systemctl is-active --quiet "$unit"
curl --fail --silent --show-error --retry 5 --retry-connrefused --retry-delay 1 --max-time 10 --resolve bloodmoonpack.com:443:127.0.0.1 'https://bloodmoonpack.com/eclipse/api/config' | python3 -c 'import json,sys; j=json.load(sys.stdin); assert j["publicRelay"] and j["rawTextures"] and j["gateway"]==sys.argv[1]; print("Restored relay:",j["gateway"])' "$expected"
curl --fail --silent --show-error --max-time 10 --resolve bloodmoonpack.com:443:127.0.0.1 'https://bloodmoonpack.com/eclipse/' -o /dev/null
echo "Pilot restored from $backup; previous state saved at $saved"

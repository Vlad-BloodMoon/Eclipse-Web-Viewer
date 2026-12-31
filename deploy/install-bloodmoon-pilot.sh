#!/usr/bin/env bash
# Run only from extracted, CI-built Eclipse server package, after review.
set -Eeuo pipefail
umask 077
cd "$(dirname "$0")/.."
[[ $EUID -eq 0 ]] || { echo "Run using sudo." >&2; exit 1; }
[[ $# -ge 1 && $# -le 2 ]] || { echo "Usage: sudo bash deploy/install-bloodmoon-pilot.sh TESTER_IP [--accept-legacy-caps]" >&2; exit 1; }
tester=$(python3 -c 'import ipaddress,sys; print(ipaddress.ip_address(sys.argv[1]))' "$1")
legacy=""
if [[ $# == 2 ]]; then
    [[ $2 == --accept-legacy-caps ]] || exit 1
    legacy=" --allow-http"
fi
vhost=/etc/apache2/sites-available/000-default-le-ssl.conf
[[ -f $vhost ]] || { echo "Expected SSL vhost missing." >&2; exit 1; }
[[ $(readlink -f /etc/apache2/sites-enabled/000-default-le-ssl.conf) == "$vhost" ]] || { echo "Unexpected enabled SSL vhost." >&2; exit 1; }
[[ $(grep -Ec '^[[:space:]]*DocumentRoot[[:space:]]+/var/www/BloodMoon[[:space:]]*$' "$vhost") == 1 ]] || { echo "Unexpected DocumentRoot." >&2; exit 1; }
grep -q 'bloodmoonpack\.com' "$vhost" || exit 1
! grep -qi eclipse "$vhost" || { echo "Existing Eclipse configuration; refusing overwrite." >&2; exit 1; }
site=/var/www/BloodMoon/eclipse
opt=/opt/eclipse-relay
confdir=/etc/eclipse-relay
include=/etc/apache2/eclipse-pilot.conf
unit=/etc/systemd/system/eclipse-relay.service
for p in "$site" "$opt" "$confdir" "$include" "$unit"; do
    [[ ! -e $p && ! -L $p ]] || { echo "Already exists: $p" >&2; exit 1; }
done
[[ -z $(ss -H -ltn 'sport = :8766') ]] || { echo "Port 8766 is occupied." >&2; exit 1; }
for f in dist/index.html dist/viewer.mjs dist/eclipse_core.wasm gateway/gateway.py gateway/assets.py gateway/environment.py gateway/relay.py gateway/lludp.py gateway/regions.py gateway/event_queue.py gateway/neighbor_circuits.py; do [[ -f $f ]] || exit 1; done
apache2ctl configtest
backup="/var/backups/eclipse-vhost-$(date +%Y%m%d-%H%M%S).conf"
[[ ! -e $backup ]] || exit 1
cp -a "$vhost" "$backup"
rollback(){
    rc=$?
    trap - EXIT
    if (( rc != 0 )); then
        echo "Pilot install failed; reverting the dedicated additions. Backup: $backup" >&2
        systemctl disable --now eclipse-relay.service 2>/dev/null || true
        cp -a "$backup" "$vhost"
        rm -f "$include" "$unit"
        rm -rf -- "$site" "$opt" "$confdir"
        systemctl daemon-reload || true
        apache2ctl configtest && systemctl reload apache2 || true
    fi
    exit "$rc"
}
trap rollback EXIT
install -d -m 0755 "$site" "$opt/gateway"
cp -r dist/. "$site/"
find "$site" -type d -exec chmod 0755 {} +
find "$site" -type f -exec chmod 0644 {} +
for f in gateway assets environment relay lludp regions event_queue neighbor_circuits; do install -m 0644 "gateway/$f.py" "$opt/gateway/$f.py"; done
install -d -m 0700 "$confdir"
secret=$(python3 -c 'import secrets; print(secrets.token_hex(32))')
printf 'ECLIPSE_RELAY_KEY=%s\n' "$secret" > "$confdir/relay.env"
# Restrict pilot to one exact client address and loopback; no public relay yet.
sed -e 's/:8765\//:8766\//g' -e "s/REPLACE_WITH_RANDOM_SECRET_32_PLUS/$secret/g" -e "/<Location \"\/eclipse\/api\/\">/a\\    Require ip 127.0.0.1 ::1 $tester" -e "s/Require all granted/Require ip 127.0.0.1 ::1 $tester/" deploy/eclipse-apache.conf.example > "$include"
unset secret
chmod 0600 "$include"
sed -e "s/REPLACE_WITH_VERIFIED_SIM_IP/51.77.38.196/g" -e 's/--port-range 9000-9100 --port 8765/--port-range 8000-8100 --port-range 9000-9100 --port 8766/' -e 's/--max-sessions 5/--max-sessions 1/' -e "s/--no-asset-cache/--no-asset-cache$legacy/" deploy/eclipse-relay.service.example > "$unit"
chmod 0644 "$unit"
# Verify insertion is in the existing HTTPS VirtualHost. Keep other sites intact.
python3 - "$vhost" "$include" <<'PYCODE'
import pathlib,re,sys
p=pathlib.Path(sys.argv[1]); s=p.read_text()
m=re.search(r'(?m)^([ \t]*)DocumentRoot[ \t]+/var/www/BloodMoon[ \t]*$',s)
if not m or not re.search(r'<VirtualHost\s+\*:443\s*>',s[:m.start()],re.I) or '</VirtualHost>' in s[:m.start()]: raise SystemExit('Unexpected SSL vhost structure')
s=s[:m.end()]+'\n'+m.group(1)+'Include '+sys.argv[2]+s[m.end():]
p.write_text(s)
PYCODE
apache2ctl configtest
systemctl daemon-reload
systemctl start eclipse-relay.service
systemctl is-active --quiet eclipse-relay.service
systemctl reload apache2
# TLS + Apache authz/proxy + relay protected config endpoint, not an actual login.
curl --fail --silent --show-error --retry 5 --retry-connrefused --retry-delay 1 --max-time 10 --resolve bloodmoonpack.com:443:127.0.0.1 'https://bloodmoonpack.com/eclipse/api/config' | python3 -c 'import json,sys; j=json.load(sys.stdin); assert j["publicRelay"] and j["rawTextures"]; print("Eclipse HTTPS relay config OK")'
curl --fail --silent --show-error --max-time 10 --resolve bloodmoonpack.com:443:127.0.0.1 'https://bloodmoonpack.com/eclipse/' -o /dev/null
systemctl enable eclipse-relay.service
trap - EXIT
printf 'Pilot enabled at https://bloodmoonpack.com/eclipse/ for %s\n' "$tester"
echo "Backup for removal: $backup"
echo "Actual grid login and performance are still to be tested."

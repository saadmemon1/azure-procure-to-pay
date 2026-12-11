#!/usr/bin/env bash
# Usage: scripts/dr-drill.sh            - fail over to nbp2p-sql-sec (Korea) while polling the live app every second
#        scripts/dr-drill.sh failback   - go back to nbp2p-sql-pri (Hong Kong)
# Prints measured RTO and RPO; every poll is saved in drill-<time>.csv
set -euo pipefail
[ "${1:-}" = failback ] && TO=nbp2p-sql-pri || TO=nbp2p-sql-sec
exec python3 - "$TO" <<'PY'
import csv, json, subprocess, sys, time, urllib.request
to = sys.argv[1]
URL = 'https://nbp2p-web-2a3hr5tq.azurewebsites.net/api/health'
FOG = ['az', 'sql', 'failover-group']; ARGS = ['-g', 'rg-nbp2p', '-s', to, '-n', 'nbp2p-fog']
rows = []

def poll():
    t = time.time(); why = ''
    try:
        r = json.load(urllib.request.urlopen(URL, timeout=5)); ok, server, hid = r['dbOk'], r['server'], r['heartbeatId']
    except Exception as e:
        ok, server, hid = False, None, None
        why = json.load(e).get('error', '') if getattr(e, 'code', 0) == 503 and 'json' in e.headers.get('content-type', '') else str(e)
    done = time.time()
    rows.append((done, ok, server, hid))
    print(f"{time.strftime('%H:%M:%S', time.localtime(done))}  {'ok  ' if ok else 'DOWN'}  {server or '-':14} {hid or why[:90]}", flush=True)
    time.sleep(max(0, 1 - (done - t)))
    return ok and server == to

role = subprocess.run([*FOG, 'show', *ARGS, '--query', 'replicationRole', '-o', 'tsv'], capture_output=True, text=True, check=True).stdout.strip()
if role == 'Primary': sys.exit(f'{to} is already the primary. Nothing to do.')
try:  # wake the app up first, so a slow first request is not counted as downtime
    urllib.request.urlopen(URL, timeout=60)
except Exception as e:
    sys.exit(f'The app is not healthy before the drill: {e}')
print('== 10 polls before the failover')
for _ in range(10): poll()
if not any(r[1] for r in rows): sys.exit('No healthy poll before the failover. Stopping.')
print(f'== FAILING OVER to {to}')
start = time.time()
az = subprocess.Popen([*FOG, 'set-primary', *ARGS, '-o', 'none'])
while not poll():
    if az.poll() not in (None, 0): sys.exit('The failover command failed; see the error above.')
    if time.time() - start > 900: sys.exit('Gave up after 15 minutes. Check the failover group in the portal.')
first = rows[-1][0]
print('== app is on the new primary; 30 more polls to check it stays up')
for _ in range(30): poll()
if az.wait(): sys.exit('The failover command reported an error; see above.')

last = max(r[0] for r in rows if r[1] and r[2] != to and r[0] < first)
stable = next((rows[i + 1][0] for i in range(len(rows) - 2, -1, -1) if not rows[i][1]), first)  # end of the last failed poll
acked = {r[3] for r in rows if r[1]}
name = f"drill-{time.strftime('%m%d-%H%M%S')}.csv"
with open(name, 'w', newline='') as f:
    w = csv.writer(f); w.writerow(['time', 'ok', 'server', 'heartbeatId'])
    w.writerows((time.strftime('%Y-%m-%dT%H:%M:%S', time.localtime(r[0])), *r[1:]) for r in rows)
for _ in range(20):  # one app instance may still be recovering
    try: have = set(json.load(urllib.request.urlopen(URL + '?ids=1', timeout=20))['ids']); break
    except Exception: time.sleep(2)
else: sys.exit(f'The app did not recover. Polls saved in {name}')
print(f'''
RTO: {first - last:.0f} s   (last good answer from the old primary -> first good answer from {to})
Fully stable after: {f'{max(stable, first) - last:.0f} s   (no failed poll after this)' if rows[-1][1] else 'NOT STABLE, the last poll still failed'}
RPO: {len(acked - have)} of {len(acked)} saved rows missing after the failover
Failed polls: {sum(not r[1] for r in rows)} of {len(rows)}, of which {sum(not r[1] for r in rows if r[0] > first)} after recovery
Saved: {name}''')
PY

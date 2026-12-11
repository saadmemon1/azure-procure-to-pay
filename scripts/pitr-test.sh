#!/usr/bin/env bash
# Usage: scripts/pitr-test.sh [minutes-ago=30]  - restore p2p as it was N minutes ago into a NEW database, time it,
# then delete that copy. The live database is never touched.
set -euo pipefail
AGO="${1:-30}"
RG=rg-nbp2p
# S2, not S1: S1 sits on slow HDD storage (spec 5.6)
COPY="p2p-restore-$(date -u +%H%M%S)"
POINT=$(date -u -v-"${AGO}"M +%Y-%m-%dT%H:%M:%SZ)
# restore on whichever server is primary right now (they swap in the DR drill)
S=$(az sql failover-group show -g $RG -s nbp2p-sql-pri -n nbp2p-fog --query "replicationRole" -o tsv | grep -q Primary && echo nbp2p-sql-pri || echo nbp2p-sql-sec)

echo "Oldest restorable moment: $(az sql db show -g $RG -s "$S" -n p2p --query earliestRestoreDate -o tsv)"
echo "==> restoring p2p on $S as of $POINT into $COPY"
T0=$(date +%s)
az sql db restore -g $RG -s "$S" -n p2p --dest-name "$COPY" --time "$POINT" --service-objective S2 -o none
T1=$(date +%s)
az sql db show -g $RG -s "$S" -n "$COPY" --query "{copy:name, status:status, tier:currentServiceObjectiveName, created:creationDate}" -o table
echo "RESTORE TIME: $(( (T1-T0)/60 )) min $(( (T1-T0)%60 )) s"
echo "==> deleting the copy $COPY (it would cost about as much as the live database)"
az sql db delete -g $RG -s "$S" -n "$COPY" --yes
echo "Databases left on $S: $(az sql db list -g $RG -s "$S" --query "join(', ', [].name)" -o tsv)"

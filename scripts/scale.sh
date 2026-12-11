#!/usr/bin/env bash
# Usage: scripts/scale.sh S1|S2|S3  - resize both copies of p2p while the app keeps running.
# Going up: secondary first, so it is never too small to keep up with the primary. Going down: primary first.
set -euo pipefail
TO="${1:?S1, S2 or S3}"; [[ "$TO" =~ ^S[123]$ ]] || { echo "S1, S2 or S3 only"; exit 1; }
RG=rg-nbp2p
ROLE=$(az sql failover-group show -g $RG -s nbp2p-sql-pri -n nbp2p-fog --query replicationRole -o tsv)
[ "$ROLE" = Primary ] && { P=nbp2p-sql-pri; S=nbp2p-sql-sec; } || { P=nbp2p-sql-sec; S=nbp2p-sql-pri; }
NOW=$(az sql db show -g $RG -s $P -n p2p --query currentServiceObjectiveName -o tsv)
[[ "$TO" > "$NOW" ]] && ORDER="$S $P" || ORDER="$P $S"
echo "Primary is $P, now $NOW. Order: $ORDER"
T0=$(date +%s)
for s in $ORDER; do
  t=$(date +%s); echo "==> $s to $TO"
  az sql db update -g $RG -s "$s" -n p2p --service-objective "$TO" --query "{server:'$s', tier:currentServiceObjectiveName, status:status}" -o tsv
  echo "    took $(( $(date +%s)-t )) s"
done
echo "SCALE TIME: $(( $(date +%s)-T0 )) s"

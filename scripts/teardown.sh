#!/usr/bin/env bash
# Usage: scripts/teardown.sh  - PERMANENTLY deletes the nbp2p project from Azure. Safe to re-run if it stops halfway.
# Only touches rg-nbp2p, rg-nbp2p-identity, their soft-deleted leftovers and the Defender for SQL plan.
# Never touches rg-29068-task3 (the Task 3 VM).
set -euo pipefail
SUB=00000000-0000-0000-0000-000000000000; RG=rg-nbp2p; LOC=eastasia
KV=nbp2p-kv-2a3hr5tq; DI=nbp2p-docintel-2a3hr5tq
[ "$(az account show --query id -o tsv)" = "$SUB" ] || { echo "Wrong subscription. Stopping."; exit 1; }
exists() { [ "$(az group exists -n "$1")" = true ]; }

if exists $RG; then az resource list -g $RG --query "[].{type:type, name:name}" -o table; fi
echo; echo "All of this is deleted for good, including the database, its backups, the invoices and the Sentinel incidents."
read -rp "Type 'delete nbp2p' to go ahead: " ok; [ "$ok" = "delete nbp2p" ] || { echo "Nothing deleted."; exit 1; }

if exists $RG; then
  for s in nbp2p-sql-pri nbp2p-sql-sec; do   # only the primary can delete the failover group
    role=$(az sql failover-group show -g $RG -s $s -n nbp2p-fog --query replicationRole -o tsv 2>/dev/null || true)
    if [ "$role" = Primary ]; then echo "==> failover group"; az sql failover-group delete -g $RG -s $s -n nbp2p-fog; fi
  done
  echo "==> $RG (can take 10 to 30 minutes)"; az group delete -n $RG --yes
fi
if exists rg-nbp2p-identity; then
  n=$(az resource list -g rg-nbp2p-identity --query 'length(@)' -o tsv)
  if [ "$n" = 0 ]; then echo "==> rg-nbp2p-identity (empty)"; az group delete -n rg-nbp2p-identity --yes; else echo "rg-nbp2p-identity is not empty, left alone"; fi
fi

echo "==> soft-deleted leftovers"
if [ -n "$(az keyvault list-deleted --query "[?name=='$KV'].name" -o tsv)" ]; then az keyvault purge -n $KV -l $LOC; fi
if [ -n "$(az cognitiveservices account list-deleted --query "[?name=='$DI'].name" -o tsv)" ]; then az cognitiveservices account purge -n $DI -g $RG -l $LOC; fi
echo "==> Defender for SQL back to Free"; az security pricing create -n SqlServers --tier Free -o none 2>/dev/null

echo; echo "== What is left in the subscription"; az group list --query "[].name" -o tsv
exists $RG && { echo "$RG still exists: run this again."; exit 1; }
echo "DONE: nbp2p is gone."

#!/usr/bin/env bash
# Usage: budget.sh <location> <email>  - creates rg-nbp2p and a $50 monthly budget (alerts 50/80/100% actual). Re-runnable.
set -euo pipefail
[ $# -eq 2 ] || { echo "usage: $0 <location> <email>" >&2; exit 1; }
LOC=$1; EMAIL=$2
SUB=$(az account show --query id -o tsv)

az group create -n rg-nbp2p -l "$LOC" -o none
echo "resource group rg-nbp2p ready"

START=$(date -u +%Y-%m-01)
END=$(( $(date -u +%Y) + 5 ))-12-31
note() { printf '"actual_gte_%s":{"enabled":true,"operator":"GreaterThanOrEqualTo","threshold":%s,"thresholdType":"Actual","contactEmails":["%s"]}' "$1" "$1" "$EMAIL"; }
BODY=$(printf '{"properties":{"category":"Cost","amount":50,"timeGrain":"Monthly","timePeriod":{"startDate":"%sT00:00:00Z","endDate":"%sT00:00:00Z"},"notifications":{%s,%s,%s}}}' \
  "$START" "$END" "$(note 50)" "$(note 80)" "$(note 100)")

# ponytail: az consumption budget create has no notification options, so PUT via REST (create-or-update, idempotent)
az rest --method put \
  --url "https://management.azure.com/subscriptions/$SUB/providers/Microsoft.Consumption/budgets/nbp2p-budget?api-version=2023-05-01" \
  --body "$BODY" -o none
az consumption budget list -o table

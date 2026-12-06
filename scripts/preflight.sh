#!/usr/bin/env bash
# Prints every preflight check; a failing check prints "FAILED: <check>" and the script continues.
set -euo pipefail

APP_ID=""
cleanup() { [ -n "$APP_ID" ] && az ad app delete --id "$APP_ID" >/dev/null 2>&1 && echo "(test app $APP_ID deleted)"; true; }
trap cleanup EXIT

# run <label> <cmd...>: print output, or FAILED line on error
run() { local label=$1; shift; echo "== $label"; "$@" || echo "FAILED: $label"; echo; }

run "az account show" az account show -o table
run "allowed locations policy" az policy assignment list \
  --query "[?parameters.listOfAllowedLocations].{name:displayName,locations:parameters.listOfAllowedLocations.value}" -o json
run "signed-in user object id" az ad signed-in-user show --query id -o tsv
run "public IP" curl -fsS https://api.ipify.org
echo

echo "== app registration create"
APP_OK=no
if APP_ID=$(az ad app create --display-name nbp2p-preflight-test --query appId -o tsv 2>/dev/null) && [ -n "$APP_ID" ]; then
  APP_OK=yes; echo "app registration: OK (appId $APP_ID)"
else
  APP_ID=""; echo "FAILED: app registration create"
fi
cleanup; APP_ID=""; echo

echo "== directory user list"
USER_OK=no
if az rest --method get --url "https://graph.microsoft.com/v1.0/users?\$top=1" >/dev/null 2>&1; then USER_OK=yes; echo "user list: OK"; else echo "FAILED: directory user list"; fi
echo

echo "== Defender for SQL pricing tier"
DEF=$(az security pricing show -n SqlServers --query pricingTier -o tsv 2>"${TMPDIR:-/tmp}/nbp2p-def.err") || { DEF="?"; echo "FAILED: Defender for SQL pricing: $(tail -c 200 "${TMPDIR:-/tmp}/nbp2p-def.err")"; }
echo "SqlServers tier: $DEF"
echo

echo "================ SUMMARY ================"
echo "subscription ID : $(az account show --query id -o tsv 2>/dev/null || echo '?')"
echo "tenant ID       : $(az account show --query tenantId -o tsv 2>/dev/null || echo '?')"
echo "entra object ID : $(az ad signed-in-user show --query id -o tsv 2>/dev/null || echo '?')"
echo "public IP       : $(curl -fsS https://api.ipify.org 2>/dev/null || echo '?')"
echo "allowed regions : see policy output above (empty = unrestricted)"
echo "app registration: $APP_OK   user list: $USER_OK   Defender SqlServers tier: $DEF"
if [ "$APP_OK" = yes ]; then echo "AUTH_MODE=easyauth  PLAYBOOK_DISABLE_USER=yes"; else echo "AUTH_MODE=switcher  PLAYBOOK_DISABLE_USER=no"; fi
echo "DEFENDER_TRIAL : decide yes/no from the tier above (Free = trial available)"
echo "primaryLocation/secondaryLocation: pick per Task 1 Step 4 (uaenorth > centralindia > first allowed)"

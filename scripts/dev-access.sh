#!/usr/bin/env bash
# Usage: scripts/dev-access.sh on|app-only|off   - who may reach the two Azure SQL servers over their PUBLIC address.
#   on        public access on + a firewall rule for this laptop's current IP (maintenance: db-rebuild, sqlcmd)
#   app-only  public access on, laptop rule removed. Primary: only the VNet rule for the app's subnet; secondary: no rules
#   off       public access disabled: only the private endpoints work
# The app always goes through the private endpoints, so it keeps working in all three modes.
set -euo pipefail
MODE="${1:-}"
case "$MODE" in on|app-only|off) ;; *) sed -n '2,6p' "$0"; exit 1 ;; esac
RG=rg-nbp2p; RULE=dev-laptop
if [ "$MODE" = on ]; then IP=$(curl -fsS https://api.ipify.org); fi # campus and home have different IPs

for S in nbp2p-sql-pri nbp2p-sql-sec; do
  echo "==> $S: $MODE"
  # Azure refuses firewall changes while public access is off, so open it first, then edit the rules, then close it.
  az sql server update -g $RG -n $S --enable-public-network true -o none
  if [ "$MODE" = on ]; then
    az sql server firewall-rule create -g $RG -s $S -n $RULE --start-ip-address "$IP" --end-ip-address "$IP" -o none
  elif [ -n "$(az sql server firewall-rule list -g $RG -s $S --query "[?name=='$RULE'].name" -o tsv)" ]; then
    az sql server firewall-rule delete -g $RG -s $S -n $RULE
  fi
  if [ "$MODE" = off ]; then az sql server update -g $RG -n $S --enable-public-network false -o none; fi
  echo "    public access: $(az sql server show -g $RG -n $S --query publicNetworkAccess -o tsv)"
  echo "    IP rules:      $(az sql server firewall-rule list -g $RG -s $S --query "join(', ', [].name)" -o tsv)"
  echo "    VNet rules:    $(az sql server vnet-rule list -g $RG -s $S --query "join(', ', [].name)" -o tsv)"
done
echo "Takes up to 5 minutes to reach every gateway."

#!/usr/bin/env bash
# Usage: deploy-infra.sh  - what-if then create infra/main.bicep in rg-nbp2p. Re-runnable.
set -euo pipefail
cd "$(dirname "$0")/../infra"
az deployment group what-if -g rg-nbp2p -p main.bicepparam -o table
az deployment group create -g rg-nbp2p -n nbp2p-main -p main.bicepparam -o table

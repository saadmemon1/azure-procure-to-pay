# nbp2p - Procure-to-Pay on Azure

Course project (Cloud Computing, IBA): a procure-to-pay system on Azure. Resource group `rg-nbp2p`; every resource name starts `nbp2p-`. No passwords or secrets are stored in this repo.

## Layout
- `scripts/` - `preflight.sh` (tenant/policy/permission checks), `budget.sh` (resource group + $50 budget)
- `scenarios/` - `reference/` sample PDFs, `.venv/` (gitignored), `out/` (gitignored)
- `docs/` - specs, plans, `preflight.md` (preflight results)
- `ReconAI-main/` - local source to port from (gitignored)

## Toolchain
Node 22 is keg-only; put it first on PATH (the default `node` stays v25):

    export PATH=/opt/homebrew/opt/node@22/bin:$PATH

Python: `python3 -m venv scenarios/.venv` (3.14).

## Setup
    az login
    scripts/preflight.sh                      # prints every check; copy results into docs/preflight.md
    scripts/budget.sh <location> <email>      # creates rg-nbp2p and the $50 monthly budget (50/80/100% alerts)

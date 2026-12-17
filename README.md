# Procure-to-Pay on Azure

A purchasing system where nobody can read the vendors' bids before the deadline: not the buyer, not the other vendors, and not the database admin.

Built as the final project for Cloud Computing at IBA Karachi, December 2026. All companies, people and documents in it are fictional.

> **Status:** finished. The Azure resources were deleted on 15 December 2026, so there is no live site. The docs describe the system as it ran.

[![Preview: a buyer is refused early access to the bids, an overbilled invoice is caught, and a playbook closes public access](docs/demo-preview.gif)](docs/demo.mp4)

**Full demo with sound** (3 min 50 s)

<video src="https://github.com/user-attachments/assets/5cf39f51-a68b-4592-87b3-375ec59c4b3f" controls playsinline width="100%"></video>

## What it does

A purchase goes through five steps: request, quotes, order, goods received, invoice.

- **Sealed bids.** Vendors submit quotations before a deadline. Until it passes, the database refuses to open them.
- **Invoice checks.** An uploaded PDF or Excel invoice is compared with the purchase order and with what the warehouse accepted. Overbilling, duplicates and changed bank details are held or blocked.
- **Evidence.** Finance sees the invoice beside the order and the receipt, with each mismatch highlighted.

Fixed rules make every decision. There is no LLM in the app; Azure AI Document Intelligence only reads the PDF.

## How Azure is used

| Part | Service |
|---|---|
| Web app | App Service, 2 instances (Next.js) |
| Data and access rules | Azure SQL with row-level security, data masking and append-only ledger tables |
| Sign-in to services | Managed identity, so there are no database passwords |
| Network | Private endpoints and private DNS; public access to the database is off |
| Invoice reading | Azure AI Document Intelligence |
| Files and secrets | Blob Storage, Key Vault |
| Detection | Microsoft Sentinel, fed by SQL audit logs and app events |
| Response | A Logic Apps playbook that closes public access and emails the owner |
| Recovery | SQL failover group, Hong Kong to Korea |
| Setup | Bicep |

The diagram is in [docs/architecture.md](docs/architecture.md).

## Measured results

| Test | Result |
|---|---|
| Planned failover between regions | App back in 4 to 8 seconds, no rows lost |
| Point-in-time restore | 18 min 38 s |
| Scaling both databases from S1 to S2 | About 3 minutes |
| Cost while running | About $4 a day |

Details: [recovery](docs/sla-ola.md), [cost](docs/cost.md).

## Known limits

- Failover is started by a script. A forced failover in a real outage was not tested and could lose the last few writes.
- Only the database runs in two regions. The web app runs in Hong Kong.
- People pick a demo user on a "Switch user" page, because Entra app registration was not available.

## Folders

| Folder | Contents |
|---|---|
| `web/` | The app (Next.js, TypeScript) and its tests |
| `db/` | Tables, roles, security rules, procedures and seed data, numbered in run order |
| `infra/` | Bicep templates |
| `sentinel/` | Detection rules (KQL) and the playbook |
| `scenarios/` | Sample documents and the script that generates them |
| `scripts/` | Deploy, reset, failover, scaling, restore and teardown |
| `docs/` | Architecture, recovery, cost, build tour, demo notes, spec and plan |

## Run the tests

The unit tests need no Azure account. They need Node 22 and Python 3, and they read the generated sample invoices, so create those first.

```bash
python3 -m venv scenarios/.venv
scenarios/.venv/bin/pip install -r scenarios/requirements.txt
scenarios/.venv/bin/python scenarios/generate.py
```

```bash
cd web
npm ci
npx vitest run test/unit
```

The tests in `web/test/integration` and the app itself need the Azure resources.

## Deploy it again

This creates paid resources. You need an Azure subscription, `az login`, `sqlcmd` and Node 22. This full sequence has not been tested on a new subscription.

1. Put your own values in `infra/main.bicepparam`: IP address, admin object ID, email and Sentinel principal ID.
2. `scripts/preflight.sh` checks permissions and policies.
3. `scripts/budget.sh <location> <email>` creates the resource group and a $50 budget alert.
4. `scripts/deploy-infra.sh` creates the Azure resources. Sentinel's Defender connection and the playbook's Outlook connection need a few portal clicks, listed in [docs/build-tour.md](docs/build-tour.md).
5. In `db/010_roles.sql`, replace the web app's name with yours if it is different.
6. `scripts/dev-access.sh on`, then `scripts/db-rebuild.sh`, then `scripts/dev-access.sh off`. The rebuild deletes any existing data.
7. `scripts/deploy-app.sh` builds the last commit and uploads it.

When you are done, `scripts/teardown.sh` deletes everything. Its subscription ID and resource names are fixed, so update them first.

## Credits

The document viewer is adapted from my earlier project, [ReconAI](https://github.com/saadmemon1/ReconAI) (Apache 2.0).

Course taught by Sir Saiyed Shahab Ahmed.

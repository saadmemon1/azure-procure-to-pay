# Build tour: "this is how I built it"

For each task: the portal pages to open, in order, what to point at, and the command that did it.
Open all tabs before the demo. Portal start: **Resource groups → rg-nbp2p**.

> Red "Failed" rows under Deployments named `Failure-Anomalies-Alert-Rule-…` or `PolicyDeployment_…` are Azure's own housekeeping deployments from the first attempt in UAE North. They are not ours. Say so if asked.

## Task 1: Budget and guardrails

| Open | Point at |
|---|---|
| Cost Management → Budgets → `nbp2p-budget` | $50/month on a $100 student credit, alerts at 50/80/100% |

Command: `scripts/budget.sh eastasia <email>` (one `az rest` PUT, because `az consumption budget` can't set alerts).
Talking point: no passwords anywhere. `az login`, Entra-only SQL and managed identity. `.env*.local` is gitignored.

## Task 2: Network, monitoring, data services

Command: `scripts/deploy-infra.sh`. It runs a **what-if** (a preview of the changes), then creates deployment `nbp2p-main` from `infra/main.bicep`.

| Open | Point at |
|---|---|
| rg-nbp2p → Settings → **Deployments** | `nbp2p-main` and its children `monitoring`, `network`, `data`, `sql`: the whole build as code, in order |
| `nbp2p-vnet` → Subnets | `app-int` 10.20.1.0/24 (delegated to App Service, Microsoft.Sql service endpoint); `pe` 10.20.2.0/24 (private endpoints) |
| `nbp2p-vnet` → Connected devices | 5 private endpoint NICs: SQL pri, SQL sec, blob, vault, docintel |
| `privatelink.database.windows.net` → Recordsets | A-records mapping the SQL server names to 10.20.2.x private IPs |
| `nbp2pst…` → Configuration | Storage account key access **Disabled** (identity only) |
| `nbp2p-kv-…` → Access configuration | **Azure RBAC** permission model (no access policies) |
| `nbp2p-docintel-…` → Pricing tier | **F0** (free), custom subdomain, private endpoint |
| `nbp2p-law`, `nbp2p-ai` | Log Analytics workspace (Sentinel sits on this later) + App Insights |

Code: `infra/modules/network.bicep`, `monitoring.bicep`, `data.bicep`.

## Task 3: SQL primary, secondary, failover group

| Open | Point at |
|---|---|
| `nbp2p-sql-pri` → Settings → **Microsoft Entra ID** | "Support only Microsoft Entra authentication" ✔. No SQL logins exist |
| `nbp2p-sql-pri` → Security → **Networking** | VNet rule `allow-app-int` (only the app's subnet), dev-IP rule (removed in Task 19) |
| `nbp2p-sql-pri` → Data management → **Failover groups** → `nbp2p-fog` | East Asia primary ↔ Korea Central secondary, policy **Manual**, listener `nbp2p-fog.database.windows.net` |
| `nbp2p-sql-pri/p2p` → Overview | Standard **S1** (DTU) |
| `nbp2p-sql-pri` → Security → **Auditing** | Audit logs → Log Analytics (feeds Sentinel) |
| `nbp2p-sql-pri` → Security → **Microsoft Defender for Cloud** | Defender for SQL on (30-day trial) |

Code: `infra/modules/sql.bicep`, `infra/modules/defender.bicep` (subscription-scope deployment `nbp2p-defender-ea`).

## Task 4: App Service

Command: `scripts/deploy-infra.sh` again, after adding `infra/modules/app.bicep`. The what-if showed **5 creates**: the plan, the web app and 3 role assignments. Its "modify" lines were noise. Verified with `az webapp show … --query "{state:state, vnet:virtualNetworkSubnetId}"` and `az appservice plan show … --query "{sku:sku.name, capacity:sku.capacity}"`, which returned B1 / 2.

| Open | Point at |
|---|---|
| `nbp2p-plan` → Scale out | **B1 × 2 instances**: load-balanced, no single point of failure |
| `nbp2p-web-…` → Settings → Networking | Outbound: VNet integration to `nbp2p-vnet/app-int` (route all) |
| `nbp2p-web-…` → Settings → Identity | System-assigned managed identity **On**: the app's own Entra identity, no passwords |
| Identity → Azure role assignments | Exactly 3 (least privilege): Storage Blob Data Contributor, Cognitive Services User, Key Vault Secrets User |
| `nbp2p-web-…` → Settings → Environment variables | `SQL_SERVER = nbp2p-fog.database.windows.net`: the failover-group listener, so the app follows a DR failover |

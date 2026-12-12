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

## Task 5: Database schema

Command: `scripts/db-rebuild.sh`. It runs `db/rebuild.sql`, then `001`–`050`, through `sqlcmd --authentication-method ActiveDirectoryDefault`, which uses my `az login` (no password). Verified with `sys.tables` queries: 2 `APPEND_ONLY_LEDGER_TABLE`s and 27 tables in schema `app`.

| Open | Point at |
|---|---|
| `p2p` → Query editor → Microsoft Entra sign-in → Tables | 27 `app.*` tables (spec 5.5 ERD); `quotations` and `quotation_lines` are ledger tables |
| Query editor: `UPDATE app.quotations SET freight_charge = 0;` | Refused: *"Updates are not allowed for the append only Ledger table"*. Even the admin can't alter a sealed bid |
| `db/004_payables.sql` | Filtered unique index `ux_invoices_paid_once`: the DB won't approve the same invoice twice. `ck_approvals_override_reason`: no override without a written reason |
| `db/050_sequences.sql` | Sequences start at 89/412/155/219, so the live demo reproduces the reference document numbers |

Viva line: dropping a ledger table doesn't delete it. It becomes `MSSQL_DroppedLedgerTable_*`, so tamper evidence survives even a reset.

## Task 7: Roles, row-level security, masking, sealed-bid procedures

Command: `scripts/db-rebuild.sh` (now also runs `010_roles`, `020_rls`, `030_masking`, `040_procs`). Proven by 17 integration tests against Azure SQL (`INTEGRATION=1 npx vitest run test/integration`).

| Open | Point at |
|---|---|
| `p2p` → Query editor → Security → Users | 5 role users **without login** + the app's managed identity `nbp2p-web-…` (external provider) |
| `db/020_rls.sql` → `sec.fn_quotation` | Sealed bids: vendor sees own; procurement/finance only after `opened_at`; **everyone else, the admin included, sees nothing** |
| Query editor (as admin): `SELECT * FROM app.quotations` | 0 rows even for the admin. Disabling the policy is the only way, and Sentinel catches that (Task 20) |
| `db/030_masking.sql` | Same SELECT, different answer: IBAN `PK36XXXX…6702` for procurement, full for finance |
| `db/040_procs.sql` | Risky writes only through checked procedures: bid deadline (50001), sealed until close (50002), override needs reason, bank check returns only yes/no |
| `scripts/ledger-verify.sh` | Prints `Ledger verification succeeded`: proof no bid was tampered with |

Viva story: the tests found that after a "doomed" transaction, `REVERT` itself fails (error 3930), which would leave a pooled connection wearing the previous user's role. Fix: `withRole` rolls back before reverting. A regression test covers it.

## Tasks 8–9: Scenario documents and seed data

Command: `scenarios/.venv/bin/python scenarios/generate.py` turns one JSON file per scenario into the PDFs (3 invoice layouts), the XLSX invoices and the seed SQL, so documents and database can never disagree. Then `scripts/db-rebuild.sh` loads `db/seed/*.sql`.

| Open | Point at |
|---|---|
| `scenarios/out/pdf/07_INV-KPP-8831.pdf` next to `scenarios/reference/07_INV-KPP-8831.pdf` | Same values; item code `NB-MUG-350W` added; `SPECIMEN / TEST DATA` footer on every page |
| Query editor: `SELECT * FROM app.vendors` | 4 fictional vendors, NTN/STRN **masked** for anyone except Finance (the admin sees them in full) |
| Query editor: `SELECT current_value, last_used_value FROM sys.sequences` | 155 / NULL: seeded history never consumed the live demo numbers |

## Tasks 10–12: Business rules and invoice reading

- `web/src/lib/award.ts`: lowest landed cost → shorter lead time → perks. The rationale sentence is built from the numbers (no AI writing).
- `web/src/lib/match.ts`: worst finding decides: block > human review > hold > auto-approve. Tolerances come from the `settings` table.
- Document Intelligence (`prebuilt-invoice`, Entra auth, no API keys) reads PDFs. Each field comes with a confidence; below 0.80 goes to a human.

| Open | Point at |
|---|---|
| `nbp2p-docintel-…` → Overview / Networking | F0 tier, key auth disabled, private endpoint |
| `web/test/unit/match.test.ts` → `scenario 1 holds` | 16 billed vs 12 accepted, 470 vs 450 → hold; should pay 6,372.00 of 8,873.60 |

Viva story (found by testing): Azure read "Grand Total Payable" at only 46–59% confidence, even on the original reference invoice. Relabelled to the common "Invoice Total", it reads at 93–94%. The vendor NTN reads at ~44% (Azure doesn't know the Pakistani label well), but the match never uses it, so it's shown but doesn't count toward confidence.

## Task 13: Who is signed in

Entra app registration was not available, so the app uses a **switch-user page** (`/switch-user`) picks one of the 8 seeded demo users.

| Open | Point at |
|---|---|
| `/switch-user` in the app | 4 staff + 4 vendor reps, from `app.app_users` |
| `web/src/lib/auth.ts` | The cookie only holds a user id; role, department and vendor are always read from the database, never from the browser |
| `nbp2p-web-…` → Environment variables | `AUTH_MODE = switcher` |


Talking point: the switcher only chooses *who you are*. *What you can see* is still enforced inside SQL (`withRole` → `EXECUTE AS` + `SESSION_CONTEXT` → row-level security), so a tampered cookie gives no more than picking that user honestly. With a tenant that allowed it, Easy Auth would replace this page and the rest of the app wouldn't change.

## Task 14: Sourcing (PR → RFQ → sealed quotations → award → PO)

Code: `web/src/lib/repo/sourcing.ts` (every DB step, each through `withRole`), `web/src/lib/time.ts` (PKT ↔ UTC), pages under `web/src/app/(roles)/`. Proven by `test/integration/sourcing.int.test.ts`: full mug flow, early opening refused (50002), award → `PO-2026-0155` for 7,200.00.

| Open | Point at |
|---|---|
| App as Sara → `/requester` | PR form; list shows HR's PRs only (RLS on department) |
| App as Bilal → RFQ page before deadline | "Sealed until …"; Open bids refused by the database, logged as `bid_open_early_attempt` |
| App as a vendor → `/vendor` | Only RFQs this vendor was invited to; can't even see who else was invited (RLS on `rfq_invites`) |
| App as Bilal after deadline | Ranking by landed cost → lead time → perks, rationale sentence built from numbers; Award writes award + PO + lines in one transaction |
| Query editor: `SELECT * FROM app.awards` / `app.purchase_orders` | `awarded_by` came from `SESSION_CONTEXT`, never from the browser |

Viva story: the screen already hid other vendors' invites, but the database didn't. Found in review, fixed with one RLS line (`db/020_rls.sql`) and a test, because "the UI hides it" is not security.

## Task 15: Delivery and goods receipt (DC + GRN)

Code: `web/src/lib/repo/fulfilment.ts`, pages `/vendor/deliveries` and `/warehouse`. Proven by `test/integration/fulfilment.int.test.ts` (5 cases).

| Open | Point at |
|---|---|
| App as Imran → `/vendor/deliveries` | Records DC for 12 of 16. Only his own POs are listed (RLS); filing a DC on another vendor's PO is refused by the database's BLOCK predicate (error 33504) |
| App as Tariq → `/warehouse` | GRN 12 received / 12 accepted → `GRN-2026-0219`, PO **partially received**, open balance 4 |
| Query editor: `SELECT po_number, status FROM app.purchase_orders` | Status changed inside the same transaction as the GRN |
| `db/003_fulfilment.sql` → `ck_grn_lines_sum` | accepted + rejected = received is a database rule, not just a form check |

Viva points: a DC line can't exceed what is still outstanding (ordered − accepted), error 50011. GRN number is drawn only after every check passes, so a typo during the demo can't burn GRN-0219. Accepted (not received) is capped at the ordered quantity, so replacements for rejected goods can still be received.

## Task 16: Invoices, matching, Finance decisions, bank changes

Code: `web/src/lib/repo/invoice.ts` (submit → Blob → read → match → one transaction), `web/src/lib/blob.ts` and `web/src/lib/events.ts` (plain REST with the managed identity / connection string, no SDKs). Proven by `test/integration/invoice.int.test.ts` (scenarios 01–05 against real Blob, Document Intelligence and SQL).

| Open | Point at |
|---|---|
| App as Imran → `/vendor/invoices`, upload `scenarios/out/pdf/07_INV-KPP-8831.pdf` | **Held**: billed 16 vs 12 accepted, 470 vs 450; expected payable **6,372.00** vs invoiced 8,873.60 |
| App as Ayesha → `/finance` → the invoice | Fields read by Azure with confidence; findings; release only by **override with a written reason** |
| `nbp2pst…` → Containers → `invoices` | The original file, named by its SHA-256 fingerprint; no public access, key access disabled |
| App as Nadia, upload `xlsx/s02_INV-ZG-2207.xlsx` | **Auto-approved** (clean three-way match, different layout/format) |
| Nadia uploads `pdf/s03_INV-ZG-3318.pdf` | **Blocked** duplicate; override refused by the database itself (filtered unique index): "cannot be paid twice" |
| Ayesha → `/finance/bank-changes` apply Crescent's request, then Hina uploads `xlsx/s04_INV-CCS-5120.xlsx`, then Ayesha overrides | **Blocked** (bank changed recently / IBAN mismatch) → override → events `bank_change_applied` + `block_overridden` (Sentinel rule 2, Task 20) |
| Faisal uploads `pdf/s05_INV-AN-0457.pdf` | **Human review**: no PO, so no match ("no PO, no pay") |
| `nbp2p-ai` → Logs: `customEvents` | The security events, with userId / vendorId |

Viva points: the IBAN check runs through `usp_bank_check`, which answers only yes/no, so vendors never see bank records. A GRN that accepts more than the vendor dispatched is held (inflated-GRN collusion). Vendors can't read each other's invoice lines, findings or bank requests: enforced by RLS, not just the screens.

## Task 17: Match review (side by side, with evidence)

Code: `web/src/components/review/review-viewer.tsx` (pdfjs viewer ported from my ReconAI repo, LLM parts removed), `web/src/lib/review.ts` (highlights, summary sentence, vendor reasons; all computed, no AI), `web/src/app/api/invoices/[id]/file/route.ts`.

| Open | Point at |
|---|---|
| App as Ayesha → held KPP invoice → **Match review** | KPIs in PKR (invoiced / expected payable / overbilled), summary sentence "Billed 16 units but 12 were accepted; unit price PKR 470.00 vs PO PKR 450.00 (+4.44%)" |
| Click a finding | PDF scrolls to the exact "16" / "470.00" box Document Intelligence returned; PO price 450 and GRN accepted 12 marked on the right |
| App as Imran → `/vendor/invoices` | "What to do" column: fixable reasons only. Fraud checks (IBAN, bank change) show only "Payment details are being verified"; Finance notes never reach vendors |
| `/api/invoices/<id>/file` as another vendor | 404: the file route asks the database (RLS) whether this user may see the invoice |

### Task 17 add-on: side-by-side documents and printable PO / GRN / DC
| Open | Point at |
|---|---|
| Match review → click finding 2 (price) | Right side jumps to the **PO** tab, unit price cell bright yellow with a thin outline; hover it for: "PO price PKR 450.00; invoice PKR 470.00 (+4.44%, tolerance 2%)" |
| Match review → click finding 1 (qty) | **GRN** tab, Accepted 12 bright yellow; hover it for "GRN-2026-0219 accepted 12 …; invoice bills 16" |
| `/documents/po/PO-2026-0155` → Download PDF | Our documents are never stored as files: rendered from the database on demand in the reference template, so the PDF can't disagree with the data. A competing vendor gets 404 (RLS) |

## Task 18: The app on App Service

Code: `scripts/deploy-app.sh` (build the last commit, zip, upload), `web/src/app/api/health/route.ts`, startup command in `infra/modules/app.bicep`.

| Open | Point at |
|---|---|
| `https://nbp2p-web-2a3hr5tq.azurewebsites.net/api/health` | `server: nbp2p-sql-pri`, `region: eastasia`, `dbOk: true`. One request proves App Service -> VNet -> failover-group listener -> SQL, signed in with the managed identity, no password |
| `nbp2p-web…` → Deployment Center → Logs | The zip deployment |
| `nbp2p-web…` → Configuration → General settings | Node 22 LTS; startup command `HOSTNAME=0.0.0.0 node server.js` |
| `nbp2p-web…` → Environment variables | Server names only: no password, no connection string for SQL / Storage / Document Intelligence |
| `nbp2p-web…` → Identity | System-assigned managed identity: the database user `nbp2p-web-2a3hr5tq` |
| App as Nadia → `/documents/po/PO-2026-0155` | 404 on the cloud app too: RLS is in the database, so it holds wherever the app runs |

Viva points: only the already-built server is uploaded (17 MB), Azure builds nothing. Two B1 instances sit behind App Service's load balancer. Each health call writes a heartbeat row; Task 23 compares the last id before and after failover to measure data loss.

## Task 19: Only the app can reach the data

Code: `scripts/dev-access.sh` (`on` / `app-only` / `off`), `devAccess = false` in `infra/main.bicepparam`.

| Open / run | Point at |
|---|---|
| State 1, `dev-access.sh app-only`: `nbp2p-sql-pri` → Networking | No IP rules; one VNet rule, `allow-app-int`. Laptop `sqlcmd`: "Client with IP address … is not allowed" (40615), although I am the database admin |
| State 2, `dev-access.sh off`: same page | Public network access **Disabled**. Laptop `sqlcmd`: "Deny Public Network Access is set to Yes" (47073) |
| `/api/health` in both states | Still `dbOk: true`: the app uses the private endpoint |
| `nbp2pst…`, `nbp2p-kv…`, `nbp2p-docintel…` → Networking | Public access disabled on Storage, Key Vault and Document Intelligence too |
| `nbp2p-vnet` → Connected devices; DNS zone `privatelink.database.windows.net` | Private endpoints; `nbp2p-sql-pri` = 10.20.2.7, `nbp2p-sql-sec` = 10.20.2.8 |

Viva points: a firewall rule leaves a public door with a guard on it; a private endpoint removes the door. The network check runs before sign-in, so stolen credentials alone are useless from outside. Azure refuses VNet rules across regions, so the Korea secondary never had one and is private-endpoint only.

## Task 20: Sentinel (SIEM)

Code: `sentinel/rules/*.kql` (the three detections), `infra/modules/sentinel.bicep`. Portal by hand: Sentinel added to `nbp2p-law`; Content hub → Defender for Cloud → subscription connected.

| Open | Point at |
|---|---|
| Sentinel → nbp2p-law → Analytics → Active rules | Early bid read (near real time), Bank change followed by block override (every 5 min), Defender for SQL alert |
| App as Bilal → open RFQ → **Open bids** before the deadline | Refused by the database; the attempt is logged |
| Sentinel → Incidents → Early bid read | High. Measured 11 Dec: click 18:52:08, incident 18:55:02 (**under 3 min**) |
| App as Ayesha: apply bank change; Hina uploads `s04`; Ayesha overrides | Incident Bank change followed by block override, **High because one person did both** (segregation of duties). Measured: **about 9½ min** |

Viva points: what we can't prevent, we detect. The app blocks early opening, but a database admin can go around the app, so every read is audited and alerted. The app's own identity is excluded from rule 1 because it has no rights on the bid tables. Rule 2 looks back 1 day: Sentinel only allows a 5-minute schedule below 2 days.

## Task 21: Playbook (SOAR)

Code: `sentinel/playbook.json` (the Logic App steps), `infra/modules/playbook.bicep`. By hand: `nbp2p-outlook-conn` → Edit API connection → Authorize → Save.

| Do / open | Point at |
|---|---|
| `scripts/dev-access.sh on`, then `sqlcmd … "SELECT TOP 1 * FROM app.quotations"` | Connects, but **0 rows**: the table holds bids, yet row-level security hides them even from the database admin |
| Wait, run it again | "Deny Public Network Access is set to Yes": the playbook closed the door. Measured 11 Dec: read 19:27:13, closed 19:32:58 (**under 6 min**); the playbook itself took 10 s |
| `nbp2p-playbook` → Runs history → the run | Each step ticked: close public access, comment, email |
| Sentinel → Incidents → the incident → activity log | The playbook's comment: who, what, containment |
| `/api/health` | Still OK: the app uses the private endpoint |

Viva points: two locks. The network decides who can connect; row-level security decides what they see. Opening the network for maintenance does not expose bids. An admin's only way in is to switch the security policy off, and that raises the same incident. The containment is closing the database's public door. It cannot undo what was already read; it stops more and leaves evidence.

SQL attacks: Defender for SQL incidents (rule 3) also run the playbook, comment and email only. An injection comes through the app, so closing the public door would not stop it; a person must investigate.

## Task 22: Backups and storage tiers

Code: lifecycle rule in `infra/modules/data.bicep`, `scripts/pitr-test.sh`.

| Do / open | Point at |
|---|---|
| Storage account → Lifecycle management | `invoices-hot-cool-archive`: cool after 30 days, archive after 180 |
| `nbp2p-sql-pri` → Backups → Retention policies | 7 days of point-in-time restore |
| `nbp2p-sql-pri` → Activity log | The restore of 11 Dec |
| `scripts/pitr-test.sh` (do NOT run live, it takes too long) | Measured 11 Dec: **18 min 38 s**, copy deleted afterwards |

Viva points: failover and backup solve different problems. A region outage needs a failover; a wrong delete is copied to the second region too, so it needs a restore. The restore makes a new database and never overwrites the live one. Archive is cheapest to keep, but slow to bring back (hours).

## Task 23: DR drill and scaling

Code: `scripts/dr-drill.sh`, `scripts/scale.sh`, reconnect logic in `web/src/lib/db.ts`.

| Do / open | Point at |
|---|---|
| `nbp2p-sql-pri` → Failover groups → `nbp2p-fog` | The map: which region is primary, before and after |
| `scripts/dr-drill.sh`, later `scripts/dr-drill.sh failback` | One request per second to the live app. measured 11–12 Dec, eight drills: RTO **4–7 s**, RPO **0** (`docs/sla-ola.md`) |
| `/api/health` | `server` changes to `nbp2p-sql-sec`; the app's settings did not change, it only knows the listener |

Viva story (found by drilling): in drill 3 one of the two app instances kept its old connections to Hong Kong, which was now read-only, so about half of the requests failed. Fix: on that exact error the app drops its connections, reconnects through the listener and retries once. Retrying is safe because a read-only database wrote nothing. The next full round recovered in 5–6 s with no failures after. That is why you run drills.

Viva points: the failover was planned, so Azure synced both sides first. A real outage needs a forced failover and can lose the last writes. Number gaps after a failover (heartbeat ids jump by 1,000) are unused cached numbers, not lost rows; the drill checks every saved row by id.

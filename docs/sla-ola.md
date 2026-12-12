# SLA / OLA: what we promise, and what it rests on

SLA = what the business is promised. OLA = what each part underneath must do to keep that promise.

## Recovery by component

| Component | Microsoft's uptime promise | If it fails | Our recovery |
|---|---|---|---|
| Entra ID (the app's managed identity) | 99.99% (paid Entra plans) | App cannot get new database tokens | Microsoft recovers it; nothing for us to fail over |
| Azure SQL (Hong Kong) | 99.99% | No reads or writes | Fail over to Korea: **4–7 s measured** |
| App Service, 2 instances | 99.95% | One instance: the other carries on. All: app down | Azure replaces instances. Hong Kong region lost: redeploy elsewhere, **not measured** |
| Private endpoint + private DNS | 99.99% (Private Link) | App cannot find the database | Re-run `scripts/deploy-infra.sh`, not measured |
| Document Intelligence | Free tier (F0): do not count on a promise | PDF invoices cannot be read | Upload the XLSX version; the rest of the app works |

All of identity, SQL, app and private link must work at once: 99.99% × 99.99% × 99.95% × 99.99% ≈ **99.92%**, about **35 minutes** of downtime a month. The weakest link is the app tier, not the database.

## Worst case: the database region is lost

| | Recovery time (RTO) | Data lost (RPO) |
|---|---|---|
| Without our DR: restore the geo-redundant backup elsewhere | Hours. Our own restore in the same region took **18 min 38 s** for a tiny database | Whatever was not yet in the copied backup |
| With our DR: failover group to Korea | **4–7 s measured** (planned failover) | **0 measured** |

**Limits, say them before being asked:**
- These were planned failovers: Azure syncs both sides first, so nothing is lost. In a real outage it is a *forced* failover and the last few writes can be lost. Not measured.
- Only the database is in two regions. The app and Korea's private endpoint are in Hong Kong, so losing that whole region also needs the app deployed elsewhere. Next step in production: a second app in Korea behind Front Door.
- Failover does not fix a wrong delete: it is copied to Korea too. That needs point-in-time restore.

## Measured, 11–12 Dec 2026

| Drill (one request per second to the live app) | RTO | Fully stable after | RPO |
|---|---|---|---|
| 1. Hong Kong → Korea | 4 s | 4 s | 0 of 54 rows |
| 2. Korea → Hong Kong | 5 s | 5 s | 0 of 57 |
| 3. Hong Kong → Korea | about 5 s | **never: one app instance stuck on the old, now read-only, database** | not measured |
| *Fix (8f991e3): on "read-only", drop the connection, reconnect, retry once* | | | |
| 4. Korea → Hong Kong | 5 s | 21 s (one late slow request) | 0 of 49 |
| 5. Hong Kong → Korea | 6 s | 6 s | 0 of 53 |
| 6. Korea → Hong Kong | 5 s | 5 s | 0 of 53 |
| 7. Hong Kong → Korea (rehearsal, 12 Dec) | about 6 s | about 6 s | not recorded here |
| 8. Korea → Hong Kong, on S3 (12 Dec) | 7 s | 7 s | 0 of 55 |

| Restore | Result |
|---|---|
| Point-in-time restore of `p2p` to 30 minutes earlier, into a new S2 database | **18 min 38 s** |
| How far back it can go | 7 days (backups are geo-redundant) |

| Scaling, S1 → S2 (app health not polled during it) | Result |
|---|---|
| Korea copy, then Hong Kong primary | 81 s + 110 s = **191 s** |

# Cost: actual figures

From Cost Management, 11 Dec 2026, 22:45 PKT. Costs arrive some hours late, so 11 Dec is incomplete.

| Service | 1–11 Dec (USD) | Share |
|---|---|---|
| SQL Database: S1 primary 4.72 + S1 secondary 4.72 | 9.44 | 51% |
| Private endpoints (5) | 5.92 | 32% |
| App Service: B1 × 2 | 2.80 | 15% |
| Private DNS zones | 0.32 | 2% |
| Storage snapshots (charged since 3 Dec, before this project existed) | 0.14 | 1% |
| Document Intelligence F0, Log Analytics, Defender trial | 0.00 | |
| **Total** | **18.61** | of a $100 credit; alert at $50 |

A full day costs **$4.18**, so about **$125 a month** if left running.

| Database size, both regions (list price) | Per day |
|---|---|
| S1 (the week's testing) | $1.94 |
| S2 (demo day) | $4.84 |
| S3 (scaled up live, then back) | $9.68 |

Billing follows the size, so an hour at S3 costs about 20 cents more than at S2. That is the point of scaling on demand.

**What we chose to pay for:** the second database (half the SQL bill) buys recovery in seconds. The private endpoints buy a database with no public door.
**What we kept free:** Document Intelligence F0, Defender's 30-day trial (about $15 per server a month after it).
**After the demo:** delete the resource group and set Defender back to Free.

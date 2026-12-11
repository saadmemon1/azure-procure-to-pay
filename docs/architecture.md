# Architecture

```mermaid
flowchart LR
  U[Staff and vendors<br/>browser] -->|HTTPS| APP
  ADMIN[Admin laptop] -. public access off .-x SQL1
  subgraph HK[East Asia, Hong Kong]
    subgraph VNET[nbp2p-vnet]
      APP[App Service B1 x 2<br/>subnet app-int]
      PE[Private endpoints<br/>subnet pe]
    end
    SQL1[(Azure SQL p2p<br/>primary)]
    BLOB[Blob Storage<br/>invoices]
    DI[Document Intelligence]
    KV[Key Vault]
    LAW[Log Analytics<br/>+ App Insights]
    SEN[Sentinel]
    LA[Logic App playbook]
  end
  subgraph KR[Korea Central]
    SQL2[(Azure SQL p2p<br/>secondary)]
  end
  APP --> PE
  PE --> SQL1 & SQL2 & BLOB & DI & KV
  SQL1 == failover group ==> SQL2
  SQL1 & SQL2 -->|audit| LAW
  APP -->|security events| LAW
  LAW --> SEN --> LA
  LA -->|closes public access| SQL1
  LA -->|email| ADMIN
```

| Lecture idea | Where it is here |
|---|---|
| 3 tiers, port hardening | Browser → app → data. The data tier has private endpoints only; public access is off, so there is no port to attack |
| Identity at the centre | The app signs in to SQL, Blob and Document Intelligence with its managed identity. No passwords exist. People use a switch-user page because Entra app registration was not available |
| Least privilege | Five database roles; row-level security decides which rows each person sees; masking hides IBANs from everyone but Finance |
| High availability | Two app instances behind Azure's load balancer |
| Disaster recovery | Failover group to Korea, RTO 4–6 s and RPO 0 in planned drills (`docs/sla-ola.md`) |
| Backups | 7 days of point-in-time restore, geo-redundant copies, restore tested |
| Tamper evidence | Bids sit in append-only ledger tables: not even the admin can edit one |
| SIEM and SOAR | Sentinel finds it (3 rules), a Logic App closes public access, comments and emails |
| Storage tiers | Invoice files: hot → cool at 30 days → archive at 180 |
| Managed metering | Budget alerts, and scaling the database up and down while it runs (`docs/cost.md`) |
| Data residency | Pakistan has no Azure region that we know of. In production this would move to a local cloud |

Everything except the hand-made portal steps is code: `infra/main.bicep`.

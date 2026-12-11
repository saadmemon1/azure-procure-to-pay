using 'main.bicep'

param primaryLocation = 'eastasia'
param secondaryLocation = 'koreacentral'
param devAccess = false // data services are private-only; scripts/dev-access.sh on reopens SQL for maintenance
param devIp = '203.0.113.10'
param adminObjectId = '00000000-0000-0000-0000-000000000000'
param notifyEmail = 's.inam.29068@khi.iba.edu.pk'
param sentinelPrincipalId = '00000000-0000-0000-0000-000000000000' // az ad sp show --id 98785600-1bb7-4fb9-b9fa-19afe2c8a360

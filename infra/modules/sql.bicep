param primaryLocation string
param secondaryLocation string
param devAccess bool
param devIp string
param adminObjectId string
param appSubnetId string
param peSubnetId string
param sqlZoneId string
param logAnalyticsId string

var adminLogin = 's.inam.29068@khi.iba.edu.pk'
var servers = [
  { name: 'nbp2p-sql-pri', location: primaryLocation }
  { name: 'nbp2p-sql-sec', location: secondaryLocation }
]
var auditGroups = [
  'BATCH_COMPLETED_GROUP'
  'SUCCESSFUL_DATABASE_AUTHENTICATION_GROUP'
  'FAILED_DATABASE_AUTHENTICATION_GROUP'
  'DATABASE_OBJECT_CHANGE_GROUP'
  'DATABASE_PERMISSION_CHANGE_GROUP'
]

resource sql 'Microsoft.Sql/servers@2023-08-01-preview' = [for s in servers: {
  name: s.name
  location: s.location
  properties: {
    minimalTlsVersion: '1.2'
    publicNetworkAccess: devAccess ? 'Enabled' : 'Disabled'
    restrictOutboundNetworkAccess: 'Disabled'
    administrators: {
      administratorType: 'ActiveDirectory'
      login: adminLogin
      sid: adminObjectId
      tenantId: subscription().tenantId
      principalType: 'User'
      azureADOnlyAuthentication: true
    }
  }
}]

resource fw 'Microsoft.Sql/servers/firewallRules@2023-08-01-preview' = [for (s, i) in servers: if (devAccess) {
  parent: sql[i]
  name: 'dev-laptop'
  properties: { startIpAddress: devIp, endIpAddress: devIp }
}]

// primary only: Azure refuses cross-region VNet rules. Skipped when public access is off, because Azure refuses
// firewall edits then; the rule already there stays (incremental deployment never deletes it)
resource vnetRule 'Microsoft.Sql/servers/virtualNetworkRules@2023-08-01-preview' = if (devAccess) {
  parent: sql[0]
  name: 'allow-app-int'
  properties: {
    virtualNetworkSubnetId: appSubnetId
    ignoreMissingVnetServiceEndpoint: false
  }
}

resource db 'Microsoft.Sql/servers/databases@2023-08-01-preview' = {
  parent: sql[0]
  name: 'p2p'
  location: primaryLocation
  sku: { name: 'S1', tier: 'Standard' }
  properties: { isLedgerOn: false }
}

resource fog 'Microsoft.Sql/servers/failoverGroups@2023-08-01-preview' = {
  parent: sql[0]
  name: 'nbp2p-fog'
  properties: {
    readWriteEndpoint: { failoverPolicy: 'Manual' }
    partnerServers: [{ id: sql[1].id }]
    databases: [db.id]
  }
}

resource pe 'Microsoft.Network/privateEndpoints@2023-11-01' = [for (s, i) in servers: {
  name: '${s.name}-pe'
  location: primaryLocation
  properties: {
    subnet: { id: peSubnetId }
    privateLinkServiceConnections: [
      {
        name: 'sql'
        properties: { privateLinkServiceId: sql[i].id, groupIds: ['sqlServer'] }
      }
    ]
  }
}]

resource peDns 'Microsoft.Network/privateEndpoints/privateDnsZoneGroups@2023-11-01' = [for (s, i) in servers: {
  parent: pe[i]
  name: 'default'
  properties: {
    privateDnsZoneConfigs: [{ name: 'sql', properties: { privateDnsZoneId: sqlZoneId } }]
  }
}]

resource masterDb 'Microsoft.Sql/servers/databases@2023-08-01-preview' existing = [for (s, i) in servers: {
  parent: sql[i]
  name: 'master'
}]

resource auditing 'Microsoft.Sql/servers/auditingSettings@2023-08-01-preview' = [for (s, i) in servers: {
  parent: sql[i]
  name: 'default'
  properties: {
    state: 'Enabled'
    isAzureMonitorTargetEnabled: true
    auditActionsAndGroups: auditGroups
  }
}]

resource diag 'Microsoft.Insights/diagnosticSettings@2021-05-01-preview' = [for (s, i) in servers: {
  scope: masterDb[i]
  name: 'audit-to-law'
  dependsOn: [auditing[i]]
  properties: {
    workspaceId: logAnalyticsId
    logs: [{ category: 'SQLSecurityAuditEvents', enabled: true }]
  }
}]

output listenerFqdn string = '${fog.name}${environment().suffixes.sqlServerHostname}'
output databaseName string = db.name
output primaryServerName string = sql[0].name
output secondaryServerName string = sql[1].name

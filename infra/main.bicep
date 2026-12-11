targetScope = 'resourceGroup'

param primaryLocation string
param secondaryLocation string
param devAccess bool
param devIp string
param adminObjectId string
param notifyEmail string
param sentinelPrincipalId string

var suffix = take(uniqueString(resourceGroup().id), 8)

module network 'modules/network.bicep' = {
  name: 'network'
  params: { location: primaryLocation }
}

module monitoring 'modules/monitoring.bicep' = {
  name: 'monitoring'
  params: { location: primaryLocation }
}

module data 'modules/data.bicep' = {
  name: 'data'
  params: {
    location: primaryLocation
    suffix: suffix
    devAccess: devAccess
    devIp: devIp
    adminObjectId: adminObjectId
    peSubnetId: network.outputs.peSubnetId
    blobZoneId: network.outputs.privateDnsZoneIds.blob
    vaultZoneId: network.outputs.privateDnsZoneIds.vault
    cogZoneId: network.outputs.privateDnsZoneIds.cognitiveservices
  }
}

module sql 'modules/sql.bicep' = {
  name: 'sql'
  params: {
    primaryLocation: primaryLocation
    secondaryLocation: secondaryLocation
    devAccess: devAccess
    devIp: devIp
    adminObjectId: adminObjectId
    appSubnetId: network.outputs.appSubnetId
    peSubnetId: network.outputs.peSubnetId
    sqlZoneId: network.outputs.privateDnsZoneIds.sql
    logAnalyticsId: monitoring.outputs.logAnalyticsId
  }
}

module app 'modules/app.bicep' = {
  name: 'app'
  params: {
    location: primaryLocation
    suffix: suffix
    appSubnetId: network.outputs.appSubnetId
    sqlListenerFqdn: sql.outputs.listenerFqdn
    sqlDatabaseName: sql.outputs.databaseName
    docIntelEndpoint: data.outputs.docIntelEndpoint
    storageAccountName: data.outputs.storageAccountName
    keyVaultName: data.outputs.keyVaultName
    appInsightsConnectionString: monitoring.outputs.appInsightsConnectionString
  }
}

// subscription-wide plan, covers both SQL servers
module defender 'modules/defender.bicep' = {
  name: 'nbp2p-defender-ea'
  scope: subscription()
}

module sentinel 'modules/sentinel.bicep' = {
  name: 'sentinel'
  params: { workspaceName: monitoring.outputs.logAnalyticsName }
}

module playbook 'modules/playbook.bicep' = {
  name: 'playbook'
  params: {
    location: primaryLocation
    workspaceName: monitoring.outputs.logAnalyticsName
    ruleIds: sentinel.outputs.playbookRuleIds
    sqlServerNames: ['nbp2p-sql-pri', 'nbp2p-sql-sec']
    notifyEmail: notifyEmail
    sentinelPrincipalId: sentinelPrincipalId
  }
  dependsOn: [sql]
}

output vnetId string = network.outputs.vnetId
output appSubnetId string = network.outputs.appSubnetId
output peSubnetId string = network.outputs.peSubnetId
output privateDnsZoneIds object = network.outputs.privateDnsZoneIds
output logAnalyticsId string = monitoring.outputs.logAnalyticsId
output appInsightsConnectionString string = monitoring.outputs.appInsightsConnectionString
output storageAccountName string = data.outputs.storageAccountName
output keyVaultName string = data.outputs.keyVaultName
output docIntelEndpoint string = data.outputs.docIntelEndpoint
// secondaryLocation is consumed by later modules (app)
output secondaryLocation string = secondaryLocation
output sqlListenerFqdn string = sql.outputs.listenerFqdn
output sqlDatabaseName string = sql.outputs.databaseName
output sqlPrimaryServerName string = sql.outputs.primaryServerName
output sqlSecondaryServerName string = sql.outputs.secondaryServerName
output webName string = app.outputs.webName
output webUrl string = app.outputs.webUrl
output webPrincipalId string = app.outputs.webPrincipalId

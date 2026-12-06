targetScope = 'resourceGroup'

param primaryLocation string
param secondaryLocation string
param devAccess bool
param devIp string
param adminObjectId string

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

output vnetId string = network.outputs.vnetId
output appSubnetId string = network.outputs.appSubnetId
output peSubnetId string = network.outputs.peSubnetId
output privateDnsZoneIds object = network.outputs.privateDnsZoneIds
output logAnalyticsId string = monitoring.outputs.logAnalyticsId
output appInsightsConnectionString string = monitoring.outputs.appInsightsConnectionString
output storageAccountName string = data.outputs.storageAccountName
output keyVaultName string = data.outputs.keyVaultName
output docIntelEndpoint string = data.outputs.docIntelEndpoint
// secondaryLocation is consumed by later modules (SQL replica, app)
output secondaryLocation string = secondaryLocation

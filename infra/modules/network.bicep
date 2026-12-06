param location string

resource vnet 'Microsoft.Network/virtualNetworks@2023-11-01' = {
  name: 'nbp2p-vnet'
  location: location
  properties: {
    addressSpace: { addressPrefixes: ['10.20.0.0/16'] }
    subnets: [
      {
        name: 'app-int'
        properties: {
          addressPrefix: '10.20.1.0/24'
          delegations: [
            { name: 'web', properties: { serviceName: 'Microsoft.Web/serverFarms' } }
          ]
          serviceEndpoints: [{ service: 'Microsoft.Sql' }]
        }
      }
      {
        name: 'pe'
        properties: { addressPrefix: '10.20.2.0/24' }
      }
    ]
  }
}

// order matters: indexes 0..3 = sql, blob, vault, cognitiveservices
var zoneNames = [
  'privatelink${environment().suffixes.sqlServerHostname}'
  'privatelink.blob.${environment().suffixes.storage}'
  'privatelink.vaultcore.azure.net'
  'privatelink.cognitiveservices.azure.com'
]

resource dns 'Microsoft.Network/privateDnsZones@2020-06-01' = [for n in zoneNames: {
  name: n
  location: 'global'
}]

@batchSize(1) // parallel links to one VNet intermittently fail with 'VNet not found'
resource links 'Microsoft.Network/privateDnsZones/virtualNetworkLinks@2024-06-01' = [for (n, i) in zoneNames: {
  parent: dns[i]
  name: 'nbp2p-vnet-link'
  location: 'global'
  properties: {
    registrationEnabled: false
    virtualNetwork: { id: vnet.id }
  }
}]

output vnetId string = vnet.id
output appSubnetId string = vnet.properties.subnets[0].id
output peSubnetId string = vnet.properties.subnets[1].id
output privateDnsZoneIds object = {
  sql: dns[0].id
  blob: dns[1].id
  vault: dns[2].id
  cognitiveservices: dns[3].id
}

param location string
param suffix string
param devAccess bool
param devIp string
param adminObjectId string
param peSubnetId string
param blobZoneId string
param vaultZoneId string
param cogZoneId string

var pna = devAccess ? 'Enabled' : 'Disabled'
var ipRule = devAccess ? [{ value: devIp }] : []

resource st 'Microsoft.Storage/storageAccounts@2023-05-01' = {
  name: 'nbp2pst${suffix}'
  location: location
  kind: 'StorageV2'
  sku: { name: 'Standard_LRS' }
  properties: {
    allowSharedKeyAccess: false
    allowBlobPublicAccess: false
    minimumTlsVersion: 'TLS1_2'
    publicNetworkAccess: pna
    networkAcls: {
      defaultAction: 'Deny'
      bypass: 'AzureServices'
      ipRules: ipRule
    }
  }
}

resource blob 'Microsoft.Storage/storageAccounts/blobServices@2023-05-01' = {
  parent: st
  name: 'default'
}

resource containers 'Microsoft.Storage/storageAccounts/blobServices/containers@2023-05-01' = [for c in ['invoices', 'attachments']: {
  parent: blob
  name: c
}]

// Storage tiers: invoices are read a lot in month 1 (hot), rarely after (cool), almost never after 6 months (archive)
resource lifecycle 'Microsoft.Storage/storageAccounts/managementPolicies@2023-05-01' = {
  parent: st
  name: 'default'
  dependsOn: [containers]
  properties: {
    policy: {
      rules: [
        {
          name: 'invoices-hot-cool-archive'
          enabled: true
          type: 'Lifecycle'
          definition: {
            filters: { blobTypes: ['blockBlob'], prefixMatch: ['invoices/'] }
            actions: {
              baseBlob: {
                tierToCool: { daysAfterModificationGreaterThan: 30 }
                tierToArchive: { daysAfterModificationGreaterThan: 180 }
              }
            }
          }
        }
      ]
    }
  }
}

resource kv 'Microsoft.KeyVault/vaults@2023-07-01' = {
  name: 'nbp2p-kv-${suffix}'
  location: location
  properties: {
    sku: { family: 'A', name: 'standard' }
    tenantId: tenant().tenantId
    enableRbacAuthorization: true
    publicNetworkAccess: pna
    networkAcls: {
      defaultAction: 'Deny'
      bypass: 'AzureServices'
      ipRules: [for r in ipRule: { value: '${r.value}/32' }]
    }
  }
}

resource di 'Microsoft.CognitiveServices/accounts@2023-05-01' = {
  name: 'nbp2p-docintel-${suffix}'
  location: location
  kind: 'FormRecognizer'
  sku: { name: 'F0' }
  properties: {
    customSubDomainName: 'nbp2p-docintel-${suffix}'
    disableLocalAuth: true
    publicNetworkAccess: pna
    networkAcls: {
      defaultAction: 'Deny'
      ipRules: ipRule
    }
  }
}

var targets = [
  { name: 'nbp2p-pe-blob', id: st.id, group: 'blob', zone: blobZoneId }
  { name: 'nbp2p-pe-vault', id: kv.id, group: 'vault', zone: vaultZoneId }
  { name: 'nbp2p-pe-docintel', id: di.id, group: 'account', zone: cogZoneId }
]

resource pes 'Microsoft.Network/privateEndpoints@2023-11-01' = [for t in targets: {
  name: t.name
  location: location
  properties: {
    subnet: { id: peSubnetId }
    privateLinkServiceConnections: [
      { name: t.name, properties: { privateLinkServiceId: t.id, groupIds: [t.group] } }
    ]
  }
}]

resource zoneGroups 'Microsoft.Network/privateEndpoints/privateDnsZoneGroups@2023-11-01' = [for (t, i) in targets: {
  parent: pes[i]
  name: 'default'
  properties: {
    privateDnsZoneConfigs: [{ name: t.group, properties: { privateDnsZoneId: t.zone } }]
  }
}]

// admin (local dev) data-plane access; local/shared-key auth is disabled
resource adminBlob 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: st
  name: guid(st.id, adminObjectId, 'blob-contrib')
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'ba92f5b4-2d11-453d-a403-e96b0029c9fe')
    principalId: adminObjectId
    principalType: 'User'
  }
}

resource adminDi 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: di
  name: guid(di.id, adminObjectId, 'cog-user')
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', 'a97b65f3-24c7-4388-baec-2e87135dc908')
    principalId: adminObjectId
    principalType: 'User'
  }
}

output storageAccountName string = st.name
output keyVaultName string = kv.name
output docIntelEndpoint string = 'https://${di.name}.cognitiveservices.azure.com/'

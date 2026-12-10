param location string
param suffix string
param appSubnetId string
param sqlListenerFqdn string
param sqlDatabaseName string
param docIntelEndpoint string
param storageAccountName string
param keyVaultName string
param appInsightsConnectionString string

// 1. The "server farm": Linux, Basic B1, 2 instances (load-balanced by Azure)
resource plan 'Microsoft.Web/serverfarms@2023-12-01' = {
  name: 'nbp2p-plan'
  location: location
  kind: 'linux'
  sku: { name: 'B1', capacity: 2 }
  properties: { reserved: true } // reserved = Linux
}

// 2. The web app itself
resource web 'Microsoft.Web/sites@2023-12-01' = {
  name: 'nbp2p-web-${suffix}'
  location: location
  identity: { type: 'SystemAssigned' } // managed identity: the app's own Entra identity, no passwords
  properties: {
    serverFarmId: plan.id
    httpsOnly: true
    virtualNetworkSubnetId: appSubnetId // VNet integration: outbound traffic leaves from app-int
    vnetRouteAllEnabled: true // ALL outbound traffic goes through the VNet, so private DNS + endpoints apply
    siteConfig: {
      linuxFxVersion: 'NODE|22-lts'
      alwaysOn: true
      appCommandLine: 'HOSTNAME=0.0.0.0 node server.js' // Next.js standalone output; App Service sets HOSTNAME to the container name, so bind all interfaces
      minTlsVersion: '1.2'
      ftpsState: 'Disabled'
      appSettings: [
        { name: 'SQL_SERVER', value: sqlListenerFqdn } // failover-group listener, never a server name
        { name: 'SQL_DATABASE', value: sqlDatabaseName }
        { name: 'DOCINTEL_ENDPOINT', value: docIntelEndpoint }
        { name: 'STORAGE_ACCOUNT', value: storageAccountName }
        { name: 'APPLICATIONINSIGHTS_CONNECTION_STRING', value: appInsightsConnectionString }
        { name: 'AUTH_MODE', value: 'switcher' }
        { name: 'TZ_DISPLAY', value: 'Asia/Karachi' }
        { name: 'SCM_DO_BUILD_DURING_DEPLOYMENT', value: 'false' } // we upload a pre-built zip
      ]
    }
  }
}

// 3. Give the managed identity least-privilege RBAC roles on the data services
resource st 'Microsoft.Storage/storageAccounts@2023-05-01' existing = { name: storageAccountName }
resource kv 'Microsoft.KeyVault/vaults@2023-07-01' existing = { name: keyVaultName }
resource di 'Microsoft.CognitiveServices/accounts@2024-10-01' existing = { name: 'nbp2p-docintel-${suffix}' }

var roles = {
  blobDataContributor: 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'
  cognitiveServicesUser: 'a97b65f3-24c7-4388-baec-2e87135dc908'
  keyVaultSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'
}

resource stRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: st
  name: guid(st.id, web.id, roles.blobDataContributor)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.blobDataContributor)
    principalId: web.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

resource diRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: di
  name: guid(di.id, web.id, roles.cognitiveServicesUser)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.cognitiveServicesUser)
    principalId: web.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

resource kvRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: kv
  name: guid(kv.id, web.id, roles.keyVaultSecretsUser)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.keyVaultSecretsUser)
    principalId: web.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

output webName string = web.name
output webUrl string = 'https://${web.properties.defaultHostName}'
output webPrincipalId string = web.identity.principalId

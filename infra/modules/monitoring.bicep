param location string

resource law 'Microsoft.OperationalInsights/workspaces@2023-09-01' = {
  name: 'nbp2p-law'
  location: location
  properties: {
    sku: { name: 'PerGB2018' }
    retentionInDays: 30
  }
}

resource ai 'Microsoft.Insights/components@2020-02-02' = {
  name: 'nbp2p-ai'
  location: location
  kind: 'web'
  properties: {
    Application_Type: 'web'
    WorkspaceResourceId: law.id
  }
}

output logAnalyticsId string = law.id
output appInsightsConnectionString string = ai.properties.ConnectionString
output logAnalyticsName string = law.name

targetScope = 'subscription'

resource sqlServers 'Microsoft.Security/pricings@2024-01-01' = {
  name: 'SqlServers'
  properties: { pricingTier: 'Standard' }
}

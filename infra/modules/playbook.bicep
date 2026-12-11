param location string
param workspaceName string
param ruleIds array // the Sentinel rules whose incidents start the playbook
param sqlServerNames array
param notifyEmail string
param sentinelPrincipalId string // the tenant's "Azure Security Insights" service principal, which starts playbooks

resource law 'Microsoft.OperationalInsights/workspaces@2023-09-01' existing = { name: workspaceName }
resource sql 'Microsoft.Sql/servers@2023-08-01-preview' existing = [for n in sqlServerNames: { name: n }]

var apis = '${subscription().id}/providers/Microsoft.Web/locations/${location}/managedApis'
var roles = {
  sentinelResponder: '3e150937-b8fe-4cfb-8069-0eaf05ecd056'
  sentinelAutomationContributor: 'f4c81013-99ee-4d62-a7ee-b3f1f648599a'
  sqlServerContributor: '6d8ee4ec-f05a-4a1d-8b00-a9b17e38b437'
}

// Sentinel connector signs in as the playbook's managed identity
resource sentinelConn 'Microsoft.Web/connections@2016-06-01' = {
  name: 'nbp2p-sentinel-conn'
  location: location
  #disable-next-line BCP089 BCP187
  kind: 'V1'
  properties: {
    displayName: 'nbp2p-sentinel'
    api: { id: '${apis}/azuresentinel' }
    #disable-next-line BCP037 BCP089
    parameterValueType: 'Alternative'
  }
}

// Outlook must be authorised once by hand: portal -> nbp2p-outlook-conn -> Edit API connection -> Authorize -> Save
resource mailConn 'Microsoft.Web/connections@2016-06-01' = {
  name: 'nbp2p-outlook-conn'
  location: location
  properties: {
    displayName: 'nbp2p-outlook'
    api: { id: '${apis}/office365' }
  }
}

resource playbook 'Microsoft.Logic/workflows@2019-05-01' = {
  name: 'nbp2p-playbook'
  location: location
  identity: { type: 'SystemAssigned' }
  properties: {
    state: 'Enabled'
    definition: loadJsonContent('../../sentinel/playbook.json')
    parameters: {
      notifyEmail: { value: notifyEmail }
      sqlServerIds: { value: [for (n, i) in sqlServerNames: sql[i].id] }
      '$connections': {
        value: {
          azuresentinel: {
            connectionId: sentinelConn.id
            connectionName: sentinelConn.name
            id: '${apis}/azuresentinel'
            connectionProperties: { authentication: { type: 'ManagedServiceIdentity' } }
          }
          office365: {
            connectionId: mailConn.id
            connectionName: mailConn.name
            id: '${apis}/office365'
          }
        }
      }
    }
  }
}

// the playbook may comment on incidents...
resource responder 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: law
  name: guid(law.id, playbook.id, roles.sentinelResponder)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.sentinelResponder)
    principalId: playbook.identity.principalId
    principalType: 'ServicePrincipal'
  }
}

// ...and close public access on the two SQL servers.
// ponytail: built-in role, so it can change other server settings too; a custom role with only servers/read+write is tighter
resource sqlContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = [for (n, i) in sqlServerNames: {
  scope: sql[i]
  name: guid(sql[i].id, playbook.id, roles.sqlServerContributor)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.sqlServerContributor)
    principalId: playbook.identity.principalId
    principalType: 'ServicePrincipal'
  }
}]

// Sentinel itself needs permission to start playbooks in this resource group
resource sentinelRuns 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  name: guid(resourceGroup().id, sentinelPrincipalId, roles.sentinelAutomationContributor)
  properties: {
    roleDefinitionId: subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roles.sentinelAutomationContributor)
    principalId: sentinelPrincipalId
    principalType: 'ServicePrincipal'
  }
}

resource automation 'Microsoft.SecurityInsights/automationRules@2024-09-01' = {
  scope: law
  name: guid(law.id, 'run-nbp2p-playbook')
  dependsOn: [sentinelRuns, responder]
  properties: {
    displayName: 'Run nbp2p-playbook on bid, bank-fraud and SQL attack incidents'
    order: 1
    triggeringLogic: {
      isEnabled: true
      triggersOn: 'Incidents'
      triggersWhen: 'Created'
      conditions: [
        {
          conditionType: 'Property'
          conditionProperties: {
            propertyName: 'IncidentRelatedAnalyticRuleIds'
            operator: 'Contains'
            propertyValues: ruleIds
          }
        }
      ]
    }
    actions: [
      {
        order: 1
        actionType: 'RunPlaybook'
        actionConfiguration: { logicAppResourceId: playbook.id, tenantId: tenant().tenantId }
      }
    ]
  }
}

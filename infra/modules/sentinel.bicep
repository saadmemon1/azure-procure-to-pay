param workspaceName string

resource law 'Microsoft.OperationalInsights/workspaces@2023-09-01' existing = { name: workspaceName }

// Sentinel switched on for the workspace (same as clicking "Add" in the portal; safe to repeat)
resource sentinel 'Microsoft.SecurityInsights/onboardingStates@2024-09-01' = {
  scope: law
  name: 'default'
  properties: {}
}

// The Defender for Cloud connector (feeds SecurityAlert, read by rule 3) was connected in the portal: Content hub.

var incident = { createIncident: true, groupingConfiguration: { enabled: false, reopenClosedIncident: false, lookbackDuration: 'PT5M', matchingMethod: 'AllEntities' } }
// one alert (and incident) per event: in a shared alert, {{Who}} and {{What}} can come from different events and blame the wrong person
var perEvent = { aggregationKind: 'AlertPerResult' }
var account = { entityType: 'Account', fieldMappings: [{ identifier: 'FullName', columnName: 'Who' }] }

resource earlyBidRead 'Microsoft.SecurityInsights/alertRules@2024-10-01-preview' = {
  scope: law
  name: guid(law.id, 'early-bid-read')
  kind: 'NRT' // near real time: runs every minute
  dependsOn: [sentinel]
  properties: {
    displayName: 'Early bid read'
    description: 'Someone tried to open sealed bids before the deadline, queried quotation tables outside the app, or switched off row-level security.'
    enabled: true
    severity: 'High'
    tactics: ['Collection']
    query: loadTextContent('../../sentinel/rules/early-bid-read.kql')
    suppressionDuration: 'PT1H'
    suppressionEnabled: false
    entityMappings: [account, { entityType: 'IP', fieldMappings: [{ identifier: 'Address', columnName: 'Ip' }] }]
    customDetails: { What: 'What' }
    alertDetailsOverride: { alertDisplayNameFormat: 'Early bid read by {{Who}}', alertDescriptionFormat: '{{Who}} {{What}}' }
    eventGroupingSettings: perEvent
    incidentConfiguration: incident
  }
}

resource bankChangeOverride 'Microsoft.SecurityInsights/alertRules@2024-10-01-preview' = {
  scope: law
  name: guid(law.id, 'bank-change-override')
  kind: 'Scheduled'
  dependsOn: [sentinel]
  properties: {
    displayName: 'Bank change followed by block override'
    description: 'Vendor bank details were changed and a fraud block for the same vendor was then overridden. High when one person did both.'
    enabled: true
    severity: 'Medium'
    tactics: ['Impact']
    query: loadTextContent('../../sentinel/rules/bank-change-override.kql')
    queryFrequency: 'PT5M'
    queryPeriod: 'P1D'
    triggerOperator: 'GreaterThan'
    triggerThreshold: 0
    suppressionDuration: 'PT1H'
    suppressionEnabled: false
    entityMappings: [account]
    customDetails: { VendorId: 'VendorId', InvoiceId: 'InvoiceId', SameUser: 'SameUser', Reason: 'Reason' }
    alertDetailsOverride: {
      alertSeverityColumnName: 'Severity'
      alertDescriptionFormat: 'Invoice {{InvoiceId}}: bank details were changed, then {{Who}} overrode the fraud block. Reason given: {{Reason}}'
    }
    eventGroupingSettings: perEvent
    incidentConfiguration: incident
  }
}

resource defenderSql 'Microsoft.SecurityInsights/alertRules@2024-10-01-preview' = {
  scope: law
  name: guid(law.id, 'defender-sql')
  kind: 'NRT'
  dependsOn: [sentinel]
  properties: {
    displayName: 'Defender for SQL alert'
    description: 'Microsoft Defender for SQL raised an alert on one of our databases.'
    enabled: true
    severity: 'High'
    query: loadTextContent('../../sentinel/rules/defender-sql.kql')
    suppressionDuration: 'PT1H'
    suppressionEnabled: false
    alertDetailsOverride: {
      alertSeverityColumnName: 'AlertSeverity'
      alertDisplayNameFormat: 'Defender for SQL: {{AlertName}}'
      alertDescriptionFormat: 'Target: {{CompromisedEntity}}. {{Description}}'
    }
    eventGroupingSettings: perEvent
    incidentConfiguration: incident
  }
}

output playbookRuleIds array = [earlyBidRead.id, bankChangeOverride.id, defenderSql.id]

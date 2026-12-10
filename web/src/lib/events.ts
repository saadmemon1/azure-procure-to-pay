// Business security events -> Application Insights customEvents (same Log Analytics workspace as SQL audit).
// SQL audit only sees role users, so these say WHICH person opened bids, applied a bank change or overrode
// a block; Sentinel rules 1 and 2 query them (spec 5.12).
export type SecurityEvent = 'bid_open_early_attempt' | 'bids_opened' | 'bank_change_applied' | 'block_overridden' | 'invoice_blocked';
type Sink = (name: SecurityEvent, props: Record<string, string>) => void | Promise<void>;

// ponytail: plain fetch to the classic ingestion endpoint (iKey auth; nbp2p-ai keeps local auth on), no SDK,
// no batching or retry. If ingestion is down the event is logged to stdout and lost.
async function appInsights(name: SecurityEvent, props: Record<string, string>) {
  const cs = process.env.APPLICATIONINSIGHTS_CONNECTION_STRING;
  if (!cs) { console.warn(`[security] ${name}`, props); return; } // local dev
  const kv = Object.fromEntries(cs.split(';').filter(Boolean).map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)]));
  const endpoint = (kv.IngestionEndpoint ?? 'https://dc.services.visualstudio.com/').replace(/\/?$/, '/');
  const r = await fetch(`${endpoint}v2.1/track`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify([{
      name: 'Microsoft.ApplicationInsights.Event', time: new Date().toISOString(), iKey: kv.InstrumentationKey,
      data: { baseType: 'EventData', baseData: { ver: 2, name, properties: props } },
    }]),
  });
  if (!r.ok) throw new Error(`App Insights ${r.status}: ${await r.text()}`);
}

let sink: Sink = appInsights;
/** Tests swap the sink; null restores Application Insights. */
export function setEventSink(s: Sink | null) { sink = s ?? appInsights; }

/** Never throws: a lost event must not fail the business action it describes. */
export async function trackSecurityEvent(name: SecurityEvent, props: Record<string, string | number | null | undefined>) {
  const p = Object.fromEntries(Object.entries(props).filter(([, v]) => v != null).map(([k, v]) => [k, String(v)]));
  try { await sink(name, p); } catch (e) { console.error(`[security] ${name} not sent`, p, e); }
}

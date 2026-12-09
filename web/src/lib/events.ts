// ponytail: stub. Task 16 replaces this with Application Insights custom events (Sentinel rule 1 reads them).
export function trackSecurityEvent(name: string, props: Record<string, unknown>) {
  console.warn(`[security] ${name}`, props);
}

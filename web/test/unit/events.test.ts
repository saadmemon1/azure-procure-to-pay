import { describe, it, expect, vi, afterEach } from 'vitest';
import { trackSecurityEvent } from '@/lib/events';

afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe('trackSecurityEvent', () => {
  it('posts an Application Insights custom event to the connection string ingestion endpoint', async () => {
    vi.stubEnv('APPLICATIONINSIGHTS_CONNECTION_STRING',
      'InstrumentationKey=abc-123;IngestionEndpoint=https://eastasia-0.in.applicationinsights.azure.com/;LiveEndpoint=https://x/');
    const fetch = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetch);
    await trackSecurityEvent('block_overridden', { userId: 4, vendorId: 2, invoiceId: 9, reason: undefined });
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('https://eastasia-0.in.applicationinsights.azure.com/v2.1/track');
    const [env] = JSON.parse(String(init.body));
    expect(env).toMatchObject({
      name: 'Microsoft.ApplicationInsights.Event', iKey: 'abc-123',
      data: { baseType: 'EventData', baseData: { name: 'block_overridden', properties: { userId: '4', vendorId: '2', invoiceId: '9' } } },
    });
  });

  it('never throws when ingestion fails', async () => {
    vi.stubEnv('APPLICATIONINSIGHTS_CONNECTION_STRING', 'InstrumentationKey=k;IngestionEndpoint=https://x/');
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(trackSecurityEvent('invoice_blocked', { userId: 1 })).resolves.toBeUndefined();
  });
});

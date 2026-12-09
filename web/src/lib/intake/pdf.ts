import DocumentIntelligence, { getLongRunningPoller, isUnexpected } from '@azure-rest/ai-document-intelligence';
import { DefaultAzureCredential } from '@azure/identity';
import { mapDiResult } from './map-di';
import type { ExtractedInvoice } from './types';

// ponytail: no retry/backoff; F0 throttling surfaces as a thrown error.
export async function analyzeInvoicePdfRaw(buf: Buffer): Promise<unknown> {
  const client = DocumentIntelligence(process.env.DOCINTEL_ENDPOINT!, new DefaultAzureCredential());
  const init = await client.path('/documentModels/{modelId}:analyze', 'prebuilt-invoice').post({ contentType: 'application/octet-stream', body: buf });
  if (isUnexpected(init)) throw new Error(`Document Intelligence: ${init.status} ${JSON.stringify(init.body)}`);
  const done = await getLongRunningPoller(client, init).pollUntilDone();
  if (isUnexpected(done)) throw new Error(`Document Intelligence: ${done.status}`);
  return (done.body as { analyzeResult: unknown }).analyzeResult;
}

export async function analyzeInvoicePdf(buf: Buffer): Promise<ExtractedInvoice> {
  return mapDiResult(await analyzeInvoicePdfRaw(buf));
}

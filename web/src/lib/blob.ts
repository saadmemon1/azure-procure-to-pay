import { DefaultAzureCredential } from '@azure/identity';

// Blob Storage over plain REST with an Entra token (shared-key auth is disabled on the account).
// ponytail: single PUT, so one blob is capped at 5000 MiB; Server Actions cap uploads far lower anyway.
const cred = new DefaultAzureCredential();

export async function uploadBlob(container: 'invoices', name: string, data: Buffer, contentType: string): Promise<string> {
  const uri = `https://${process.env.STORAGE_ACCOUNT}.blob.core.windows.net/${container}/${encodeURIComponent(name)}`;
  const { token } = await cred.getToken('https://storage.azure.com/.default');
  const r = await fetch(uri, {
    method: 'PUT',
    headers: { authorization: `Bearer ${token}`, 'x-ms-version': '2023-11-03', 'x-ms-blob-type': 'BlockBlob', 'content-type': contentType },
    body: new Uint8Array(data),
  });
  if (!r.ok) throw new Error(`Blob upload ${r.status}: ${await r.text()}`);
  return uri;
}

// Streams a blob back. Only URIs on our own account: the bearer token must never go to a host taken from the DB.
export async function getBlob(uri: string): Promise<Response> {
  if (!uri.startsWith(`https://${process.env.STORAGE_ACCOUNT}.blob.core.windows.net/`)) throw new Error('blob outside the storage account');
  const { token } = await cred.getToken('https://storage.azure.com/.default');
  const r = await fetch(uri, { headers: { authorization: `Bearer ${token}`, 'x-ms-version': '2023-11-03' } });
  if (!r.ok) throw new Error(`Blob read ${r.status}`);
  return r;
}

import FormDataUpload from 'form-data';
import { PassThrough, Readable } from 'stream';
import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';

export const farFuture = () => 100 * 365 * 24 * 3600;

export const env = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set. Register a free developer app for this service and add its keys to the environment`);
  return v;
};

export const redirectUri = (identifier: string) => `${process.env.FRONTEND_URL}/integrations/social/${identifier}`;

export const form = (o: Record<string, string | number | boolean | undefined>) =>
  new URLSearchParams(Object.entries(o).filter(([, v]) => v !== undefined).map(([k, v]) => [k, String(v)]));

export const kindOf = (path: string): 'image' | 'video' | 'audio' | 'other' => {
  const ext = (path.split('?')[0].split('.').pop() || '').toLowerCase();
  if (['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'apng'].includes(ext)) return 'image';
  if (['mp4', 'mov', 'webm', 'm4v', 'avi', 'mkv', 'mpeg', 'mpg'].includes(ext)) return 'video';
  if (['mp3', 'm4a', 'wav', 'ogg', 'flac', 'aac'].includes(ext)) return 'audio';
  return 'other';
};

export const safe = (url: string, init: RequestInit = {}) =>
  fetch(url, {
    ...init,
    // @ts-ignore - undici-only option; blocks SSRF to internal IPs
    dispatcher: getSsrfSafeDispatcher(),
  });

// Streams a file from storage into a multipart upload without holding it in memory
export async function streamUpload(
  target: string,
  fileUrl: string,
  field: string,
  fields: Record<string, string>,
  headers: Record<string, string> = {}
) {
  const src = await safe(fileUrl, { headers: { 'accept-encoding': 'identity' } });
  if (!src.ok || !src.body) throw new Error(`Failed to fetch media: ${src.statusText}`);
  const length = Number(src.headers.get('content-length') || 0);
  const name = fileUrl.split('/').pop()?.split('?')[0] || 'file';
  const fd = new FormDataUpload();
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  fd.append(field, Readable.fromWeb(src.body as any), { filename: name, ...(length ? { knownLength: length } : {}) });
  return safe(target, {
    method: 'POST',
    headers: { ...fd.getHeaders(), ...(length ? { 'Content-Length': String(fd.getLengthSync()) } : {}), ...headers },
    body: fd.pipe(new PassThrough()),
    duplex: 'half',
  } as any);
}

export const json = async (res: Response) => {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return { _raw: text.slice(0, 200) };
  }
};

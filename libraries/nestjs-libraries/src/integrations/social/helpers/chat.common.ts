import { getSsrfSafeDispatcher } from '@gitroom/nestjs-libraries/dtos/webhooks/ssrf.safe.dispatcher';

// fetch that refuses internal addresses (SSRF), shared by the team-chat adapters
export const safeFetch = (url: string, init: RequestInit = {}) =>
  fetch(url, {
    ...init,
    // @ts-ignore - undici-only option; blocks SSRF to internal IPs
    dispatcher: getSsrfSafeDispatcher(),
  });

export const cleanHttps = (u: string, fallback = '') => {
  const v = String(u || fallback).trim().replace(/\/+$/, '');
  return /^https:\/\/[^\s/]+/.test(v) ? v : '';
};

export const farFuture = () => 100 * 365 * 24 * 3600;

export async function fetchFile(url: string, max = 50 * 1024 * 1024) {
  const f = await safeFetch(url);
  if (!f.ok) throw new Error(`Failed to fetch media: ${f.statusText}`);
  const size = Number(f.headers.get('content-length') || 0);
  if (size > max) throw new Error(`File is larger than ${Math.round(max / 1048576)} MB`);
  const buf = Buffer.from(await f.arrayBuffer());
  return {
    buf,
    mime: f.headers.get('content-type') || 'application/octet-stream',
    name: url.split('/').pop()?.split('?')[0] || 'file',
  };
}

export const multipart = (field: string, f: { buf: Buffer; mime: string; name: string }, extra: Record<string, string> = {}) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries(extra)) fd.append(k, v);
  fd.append(field, new Blob([f.buf], { type: f.mime }), f.name);
  return fd;
};

// Markdown -> Google Chat's own text markup (*bold* _italic_ ~strike~ `code` <url|text>)
export function markdownToGoogleChat(md: string) {
  // italics first, so the single-asterisk bold we produce below is not re-read as italic
  return md
    .replace(/\r\n/g, '\n')
    .replace(/(?<![\w*])\*(?!\s)([^*\n]*[^*\s])\*(?![\w*])/g, '_$1_')
    .replace(/^#{1,6}\s+(.*)$/gm, '*$1*')
    .replace(/\*\*([^*\n]+)\*\*/g, '*$1*')
    .replace(/~~([^~\n]+)~~/g, '~$1~')
    .replace(/!?\[([^\]\n]*)\]\((https?:\/\/[^\s)]+)\)/g, '<$2|$1>');
}

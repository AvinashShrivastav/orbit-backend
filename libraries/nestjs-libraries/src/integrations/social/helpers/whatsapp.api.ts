import { createHmac, timingSafeEqual } from 'node:crypto';

// WhatsApp Business Cloud API (Meta Graph). Everything that talks to Meta lives
// here so the provider (scheduled sends) and the service (templates, inbox,
// replies) use the same code.
export const GRAPH_VERSION = process.env.WHATSAPP_GRAPH_VERSION || 'v23.0';
// WHATSAPP_GRAPH_URL points the code at a test server
export const GRAPH = process.env.WHATSAPP_GRAPH_URL || `https://graph.facebook.com/${GRAPH_VERSION}`;

export interface WhatsappCreds {
  accessToken: string;
  businessAccountId: string;
  phoneNumberId: string;
  appSecret?: string;
  verifyToken?: string;
}

export class WhatsappApiError extends Error {
  constructor(
    message: string,
    public code?: number,
    public status?: number
  ) {
    super(message);
  }
  // 190: the access token expired or was revoked, only a reconnect fixes it
  get tokenProblem() {
    return this.code === 190 || this.status === 401;
  }
}

const readable = (e: any, status: number) => {
  const err = e?.error || {};
  const code: number | undefined = err.code;
  // the numbers Meta documents for the cases people hit most
  if (code === 131047 || code === 131051)
    return 'WhatsApp only allows free text within 24 hours of the customer\'s last message. Send an approved template instead.';
  if (code === 131026) return 'That number is not on WhatsApp, or it cannot receive messages from this business.';
  if (code === 132001) return 'That template does not exist in this language. Check its name and language.';
  if (code === 132000) return 'The number of template variables does not match the template.';
  if (code === 190) return 'The access token expired or was revoked. Reconnect the account with a new token.';
  const detail = err.error_user_msg || err.error_data?.details || err.message;
  return detail ? String(detail) : `WhatsApp returned ${status}`;
};

export async function graph<T = any>(
  token: string,
  method: 'GET' | 'POST' | 'DELETE',
  path: string,
  body?: unknown
): Promise<T> {
  const res = await fetch(`${GRAPH}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20000),
  });
  const text = await res.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (!res.ok) {
    throw new WhatsappApiError(readable(data, res.status), data?.error?.code, res.status);
  }
  return data as T;
}

// ---- numbers ----
// WhatsApp wants the number in international form with digits only
export const normalizeNumber = (raw: string) => {
  const digits = String(raw || '').replace(/[^\d]/g, '');
  return /^\d{8,15}$/.test(digits) ? digits : '';
};

export const splitRecipients = (raw: string) => {
  // one number per comma, semicolon or line: a number itself has spaces and brackets in it
  const all = String(raw || '')
    .split(/[,;\n]+/)
    .map((x) => x.trim())
    .filter(Boolean);
  const valid: string[] = [];
  const invalid: string[] = [];
  for (const item of all) {
    const n = normalizeNumber(item);
    if (n) {
      if (!valid.includes(n)) valid.push(n);
    } else invalid.push(item);
  }
  return { valid, invalid };
};

// "a, b, c" or a JSON array of strings: the values of {{1}}, {{2}}... in the body
export const parseVariables = (raw?: string): string[] => {
  const text = String(raw || '').trim();
  if (!text) return [];
  if (text.startsWith('[')) {
    try {
      const list = JSON.parse(text);
      if (Array.isArray(list)) return list.map((v) => String(v));
    } catch {}
  }
  return text.split(/\s*[,\n]\s*/).filter((v) => v.length);
};

// ---- messages ----
export type Media = { type: 'image' | 'video' | 'audio' | 'gif' | 'document'; path: string };

const mediaKind = (m: Media): 'image' | 'video' | 'document' =>
  m.type === 'video' ? 'video' : m.type === 'image' || m.type === 'gif' ? 'image' : 'document';

export const textMessage = (to: string, body: string) => ({
  messaging_product: 'whatsapp',
  recipient_type: 'individual',
  to,
  type: 'text',
  text: { body, preview_url: true },
});

export const mediaMessage = (to: string, media: Media, caption?: string) => {
  const kind = mediaKind(media);
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: kind,
    [kind]: { link: media.path, ...(caption && kind !== 'document' ? { caption } : {}) },
  };
};

export const templateMessage = (
  to: string,
  name: string,
  language: string,
  variables: string[],
  header?: Media
) => {
  const components: any[] = [];
  if (header) {
    const kind = mediaKind(header);
    components.push({ type: 'header', parameters: [{ type: kind, [kind]: { link: header.path } }] });
  }
  if (variables.length) {
    components.push({ type: 'body', parameters: variables.map((text) => ({ type: 'text', text })) });
  }
  return {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to,
    type: 'template',
    template: { name, language: { code: language }, ...(components.length ? { components } : {}) },
  };
};

export const send = async (creds: Pick<WhatsappCreds, 'accessToken' | 'phoneNumberId'>, payload: any) => {
  const r = await graph<{ messages?: { id: string }[] }>(creds.accessToken, 'POST', `/${creds.phoneNumberId}/messages`, payload);
  return r.messages?.[0]?.id || '';
};

// ---- webhook ----
// Meta signs the raw request body with the app secret: sha256=<hex>
export const signatureValid = (raw: Buffer, header: string | undefined, secret: string) => {
  if (!header || !secret || !Buffer.isBuffer(raw)) return false;
  const expected = Buffer.from('sha256=' + createHmac('sha256', secret).update(raw).digest('hex'));
  const got = Buffer.from(String(header));
  return got.length === expected.length && timingSafeEqual(got, expected);
};

export const safeEqual = (a: string, b: string) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

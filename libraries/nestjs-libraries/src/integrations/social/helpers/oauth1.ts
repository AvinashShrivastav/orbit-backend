import { createHmac, randomBytes } from 'crypto';

// RFC 3986 percent-encoding, as OAuth 1.0a requires
export const pct = (s: string) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export interface OAuth1Creds {
  consumerKey: string;
  consumerSecret: string;
  token?: string;
  tokenSecret?: string;
}

export function oauth1Signature(
  method: string,
  url: string,
  params: Record<string, string>,
  consumerSecret: string,
  tokenSecret = ''
) {
  const base = [
    method.toUpperCase(),
    pct(url),
    pct(
      Object.entries(params)
        .map(([k, v]) => [pct(k), pct(v)] as const)
        .sort((a, b) => (a[0] === b[0] ? (a[1] < b[1] ? -1 : 1) : a[0] < b[0] ? -1 : 1))
        .map(([k, v]) => `${k}=${v}`)
        .join('&')
    ),
  ].join('&');
  return createHmac('sha1', `${pct(consumerSecret)}&${pct(tokenSecret)}`).update(base).digest('base64');
}

// Authorization header for a request. `extra` are oauth_* params (callback, verifier) and
// `body` are the form params of the request, which take part in the signature.
export function oauth1Header(
  method: string,
  url: string,
  c: OAuth1Creds,
  body: Record<string, string> = {},
  extra: Record<string, string> = {},
  fixed?: { nonce: string; timestamp: string }
) {
  const oauth: Record<string, string> = {
    oauth_consumer_key: c.consumerKey,
    oauth_nonce: fixed?.nonce ?? randomBytes(16).toString('hex'),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: fixed?.timestamp ?? String(Math.floor(Date.now() / 1000)),
    oauth_version: '1.0',
    ...(c.token ? { oauth_token: c.token } : {}),
    ...extra,
  };
  oauth.oauth_signature = oauth1Signature(method, url, { ...body, ...oauth }, c.consumerSecret, c.tokenSecret);
  return (
    'OAuth ' +
    Object.entries(oauth)
      .map(([k, v]) => `${pct(k)}="${pct(v)}"`)
      .join(', ')
  );
}

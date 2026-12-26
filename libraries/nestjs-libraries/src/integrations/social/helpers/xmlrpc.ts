// Minimal XML-RPC client: enough for the MetaWeblog / Blogger / LiveJournal families.
export type Http = (url: string, init?: RequestInit) => Promise<Response>;

export class XmlRpcDate {
  constructor(public date: Date) {}
}

const esc = (s: string) =>
  s.replace(/[<>&]/g, (c) => (c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&amp;')).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');
const unesc = (s: string) =>
  s
    .replace(/&#x([0-9a-fA-F]+);/g, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(parseInt(d, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');

export function encodeValue(v: any): string {
  if (v instanceof XmlRpcDate) {
    return `<value><dateTime.iso8601>${v.date.toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, '')}</dateTime.iso8601></value>`;
  }
  if (typeof v === 'boolean') return `<value><boolean>${v ? 1 : 0}</boolean></value>`;
  if (typeof v === 'number') return Number.isInteger(v) ? `<value><int>${v}</int></value>` : `<value><double>${v}</double></value>`;
  if (Array.isArray(v)) return `<value><array><data>${v.map(encodeValue).join('')}</data></array></value>`;
  if (v && typeof v === 'object')
    return `<value><struct>${Object.entries(v)
      .filter(([, x]) => x !== undefined && x !== null)
      .map(([k, x]) => `<member><name>${esc(k)}</name>${encodeValue(x)}</member>`)
      .join('')}</struct></value>`;
  return `<value><string>${esc(String(v ?? ''))}</string></value>`;
}

export const encodeCall = (method: string, params: any[]) =>
  `<?xml version="1.0" encoding="UTF-8"?><methodCall><methodName>${esc(method)}</methodName><params>${params
    .map((p) => `<param>${encodeValue(p)}</param>`)
    .join('')}</params></methodCall>`;

type Tok = { t: 'open' | 'close' | 'self' | 'text'; v: string };

function tokenize(xml: string): Tok[] {
  const out: Tok[] = [];
  const re = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([A-Za-z0-9_.:-]+)[^>]*?(\/?)>|([^<]+)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[1] !== undefined) out.push({ t: 'text', v: m[1] }); // CDATA is literal
    else if (m[3]) out.push({ t: m[2] ? 'close' : m[4] ? 'self' : 'open', v: m[3].toLowerCase() });
    else if (m[5] !== undefined) out.push({ t: 'text', v: unesc(m[5]) });
  }
  return out;
}

export function decodeResponse(xml: string): any {
  const toks = tokenize(xml);
  let i = 0;
  const peek = () => toks[i];
  const expectClose = (name: string) => {
    while (i < toks.length && !(toks[i].t === 'close' && toks[i].v === name)) i++;
    i++;
  };
  const skipWs = () => {
    while (peek() && peek().t === 'text' && !peek().v.trim()) i++;
  };

  function parseValue(): any {
    // positioned just after <value>
    let text = '';
    let result: any = undefined;
    let typed = false;
    while (i < toks.length) {
      const tk = toks[i];
      if (tk.t === 'close' && tk.v === 'value') {
        i++;
        return typed ? result : text;
      }
      if (tk.t === 'text') {
        text += tk.v;
        i++;
      } else if (tk.t === 'open' || tk.t === 'self') {
        i++;
        typed = true;
        const n = tk.v;
        if (tk.t === 'self') {
          result = n === 'string' ? '' : n === 'nil' ? null : result;
          continue;
        }
        if (n === 'struct') {
          const obj: Record<string, any> = {};
          while (i < toks.length && !(toks[i].t === 'close' && toks[i].v === 'struct')) {
            if (toks[i].t === 'open' && toks[i].v === 'member') {
              i++;
              let name = '';
              let val: any;
              while (i < toks.length && !(toks[i].t === 'close' && toks[i].v === 'member')) {
                if (toks[i].t === 'open' && toks[i].v === 'name') {
                  i++;
                  name = toks[i]?.t === 'text' ? toks[i++].v : '';
                  expectClose('name');
                } else if (toks[i].t === 'open' && toks[i].v === 'value') {
                  i++;
                  val = parseValue();
                } else i++;
              }
              i++;
              obj[name] = val;
            } else i++;
          }
          i++;
          result = obj;
        } else if (n === 'array') {
          const arr: any[] = [];
          while (i < toks.length && !(toks[i].t === 'close' && toks[i].v === 'array')) {
            if (toks[i].t === 'open' && toks[i].v === 'value') {
              i++;
              arr.push(parseValue());
            } else i++;
          }
          i++;
          result = arr;
        } else {
          let s = '';
          while (i < toks.length && !(toks[i].t === 'close' && toks[i].v === n)) {
            if (toks[i].t === 'text') s += toks[i].v;
            i++;
          }
          i++;
          result =
            n === 'int' || n === 'i4' || n === 'i8' ? parseInt(s, 10) : n === 'double' ? parseFloat(s) : n === 'boolean' ? s.trim() === '1' : n === 'nil' ? null : s;
        }
      } else {
        i++;
      }
    }
    return typed ? result : text;
  }

  let fault = false;
  while (i < toks.length) {
    const tk = toks[i++];
    if (tk.t === 'open' && tk.v === 'fault') fault = true;
    if (tk.t === 'open' && tk.v === 'value') {
      const v = parseValue();
      if (fault) throw new Error(`XML-RPC fault ${v?.faultCode ?? ''}: ${v?.faultString ?? 'unknown error'}`.trim());
      return v;
    }
  }
  skipWs();
  throw new Error('XML-RPC: the server did not return a valid response');
}

export async function xmlrpc(http: Http, endpoint: string, method: string, params: any[]): Promise<any> {
  const res = await http(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'text/xml; charset=UTF-8', 'User-Agent': 'orbit-xmlrpc' },
    body: encodeCall(method, params),
  });
  const text = await res.text();
  if (!res.ok && !/<methodResponse/i.test(text)) throw new Error(`XML-RPC: HTTP ${res.status}`);
  return decodeResponse(text);
}

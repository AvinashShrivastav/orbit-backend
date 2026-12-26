export const xmlEsc = (s: string) =>
  s.replace(/[<>&"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;' } as any)[c]).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

export interface AtomEntryInput {
  title: string;
  content: string;
  contentType: 'text/html' | 'text/x-markdown' | 'text/plain';
  author?: string;
  categories?: string[];
  draft?: boolean;
  hatena?: boolean; // adds the app:control block Hatena understands
}

export function buildAtomEntry(e: AtomEntryInput) {
  return `<?xml version="1.0" encoding="utf-8"?>
<entry xmlns="http://www.w3.org/2005/Atom" xmlns:app="http://www.w3.org/2007/app">
<title>${xmlEsc(e.title)}</title>${e.author ? `\n<author><name>${xmlEsc(e.author)}</name></author>` : ''}
<content type="${e.contentType}">${xmlEsc(e.content)}</content>${(e.categories || []).map((c) => `\n<category term="${xmlEsc(c)}" />`).join('')}${
    e.hatena ? `\n<app:control><app:draft>${e.draft ? 'yes' : 'no'}</app:draft></app:control>` : ''
  }
</entry>`;
}

// Public link of a created entry: rel="alternate" href, else the Location header
export function entryLinks(xml: string) {
  const links = [...xml.matchAll(/<link\b[^>]*>/g)].map((m) => m[0]);
  const attr = (tag: string, n: string) => new RegExp(`\\b${n}="([^"]*)"`).exec(tag)?.[1];
  const alt = links.find((l) => attr(l, 'rel') === 'alternate');
  const edit = links.find((l) => attr(l, 'rel') === 'edit');
  const dec = (s?: string) => s?.replace(/&amp;/g, '&');
  return { alternate: dec(alt && attr(alt, 'href')), edit: dec(edit && attr(edit, 'href')) };
}

export const basicAuth = (u: string, p: string) => `Basic ${Buffer.from(`${u}:${p}`, 'utf8').toString('base64')}`;

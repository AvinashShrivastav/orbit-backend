// Markdown -> Leaflet (pub.leaflet.pages.linearDocument) blocks. Supports headings, paragraphs,
// bold, italic, inline code and links. Lists, quotes and code fences become plain text blocks.
const FACET = 'pub.leaflet.richtext.facet';
const byteLen = (s: string) => Buffer.byteLength(s, 'utf8');

type Feature = { $type: string; uri?: string };
type Facet = { $type: string; index: { byteStart: number; byteEnd: number }; features: Feature[] };

export function inlineToText(src: string): { plaintext: string; facets: Facet[] } {
  const re = /\*\*([^*]+)\*\*|(?<![\w*])\*([^*\n]+)\*(?![\w*])|(?<![\w])_([^_\n]+)_(?![\w])|`([^`\n]+)`|\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g;
  let plain = '';
  let last = 0;
  const facets: Facet[] = [];
  let m: RegExpExecArray | null;
  const add = (text: string, f: Feature) => {
    const start = byteLen(plain);
    plain += text;
    facets.push({ $type: FACET, index: { byteStart: start, byteEnd: start + byteLen(text) }, features: [f] });
  };
  while ((m = re.exec(src))) {
    plain += src.slice(last, m.index);
    if (m[1] !== undefined) add(m[1], { $type: `${FACET}#bold` });
    else if (m[2] !== undefined) add(m[2], { $type: `${FACET}#italic` });
    else if (m[3] !== undefined) add(m[3], { $type: `${FACET}#italic` });
    else if (m[4] !== undefined) add(m[4], { $type: `${FACET}#code` });
    else add(m[5], { $type: `${FACET}#link`, uri: m[6] });
    last = m.index + m[0].length;
  }
  plain += src.slice(last);
  return { plaintext: plain, facets };
}

export function markdownToLeafletBlocks(md: string) {
  const blocks: any[] = [];
  const wrap = (block: any) => ({ $type: 'pub.leaflet.pages.linearDocument#block', block });
  const para: string[] = [];
  const flush = () => {
    if (!para.length) return;
    const { plaintext, facets } = inlineToText(para.join(' ').trim());
    if (plaintext) blocks.push(wrap({ $type: 'pub.leaflet.blocks.text', plaintext, ...(facets.length ? { facets } : {}) }));
    para.length = 0;
  };
  let inFence = false;
  for (const raw of md.replace(/\r\n/g, '\n').split('\n')) {
    const line = raw.trimEnd();
    if (/^```/.test(line)) {
      inFence = !inFence;
      flush();
      continue;
    }
    if (inFence) {
      if (line) blocks.push(wrap({ $type: 'pub.leaflet.blocks.text', plaintext: line }));
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      const { plaintext, facets } = inlineToText(h[2]);
      blocks.push(wrap({ $type: 'pub.leaflet.blocks.header', level: Math.min(h[1].length, 3), plaintext, ...(facets.length ? { facets } : {}) }));
      continue;
    }
    const img = /^!\[([^\]]*)\]\((https?:\/\/[^\s)]+)\)$/.exec(line);
    if (img) {
      flush();
      const label = img[1] || 'Image';
      blocks.push(wrap({ $type: 'pub.leaflet.blocks.text', plaintext: label, facets: [{ $type: FACET, index: { byteStart: 0, byteEnd: byteLen(label) }, features: [{ $type: `${FACET}#link`, uri: img[2] }] }] }));
      continue;
    }
    if (!line.trim()) {
      flush();
      continue;
    }
    const item = /^\s*(?:[-*+]|\d+\.)\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const { plaintext, facets } = inlineToText(`• ${item[1]}`);
      blocks.push(wrap({ $type: 'pub.leaflet.blocks.text', plaintext, ...(facets.length ? { facets } : {}) }));
      continue;
    }
    para.push(line.replace(/^>\s?/, ''));
  }
  flush();
  return blocks;
}

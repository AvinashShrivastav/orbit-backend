export type TgNode =
  | string
  | { tag: string; attrs?: Record<string, string>; children?: TgNode[] };

// Inline: **bold** or __bold__, *italic*, `code`, [text](url), ![alt](src)
function inline(text: string): TgNode[] {
  const out: TgNode[] = [];
  const re =
    /(!\[([^\]]*)\]\(([^)\s]+)\)|\[([^\]]+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*|`([^`]+)`|__([^_]+)__)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    if (m[3]) out.push({ tag: 'img', attrs: { src: m[3] } });
    else if (m[5]) out.push({ tag: 'a', attrs: { href: m[5] }, children: [m[4]] });
    else if (m[6]) out.push({ tag: 'strong', children: [m[6]] });
    else if (m[7]) out.push({ tag: 'em', children: [m[7]] });
    else if (m[8]) out.push({ tag: 'code', children: [m[8]] });
    else if (m[9]) out.push({ tag: 'strong', children: [m[9]] });
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

// Telegraph allows only h3/h4 headings, p, ul/ol/li, blockquote, pre, hr, img, figure.
export function markdownToTelegraph(md: string): TgNode[] {
  const nodes: TgNode[] = [];
  const lines = md.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }

    if (line.startsWith('```')) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) buf.push(lines[i++]);
      i++;
      nodes.push({ tag: 'pre', children: [buf.join('\n')] });
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      nodes.push({ tag: h[1].length <= 2 ? 'h3' : 'h4', children: inline(h[2]) });
      i++; continue;
    }
    if (/^(-{3,}|\*{3,})$/.test(line.trim())) { nodes.push({ tag: 'hr' }); i++; continue; }
    if (line.startsWith('>')) {
      const buf: string[] = [];
      while (i < lines.length && lines[i].startsWith('>')) buf.push(lines[i++].replace(/^>\s?/, ''));
      nodes.push({ tag: 'blockquote', children: inline(buf.join(' ')) });
      continue;
    }
    const ul = /^\s*[-*+]\s+/, ol = /^\s*\d+\.\s+/;
    if (ul.test(line) || ol.test(line)) {
      const ordered = ol.test(line);
      const re = ordered ? ol : ul;
      const items: TgNode[] = [];
      while (i < lines.length && re.test(lines[i]))
        items.push({ tag: 'li', children: inline(lines[i++].replace(re, '')) });
      nodes.push({ tag: ordered ? 'ol' : 'ul', children: items });
      continue;
    }
    const buf: string[] = [];
    while (i < lines.length && lines[i].trim() && !/^(#{1,6}\s|>|```|\s*[-*+]\s|\s*\d+\.\s)/.test(lines[i]))
      buf.push(lines[i++]);
    const kids = inline(buf.join(' '));
    // a lone image becomes a figure, as Telegraph expects
    if (kids.length === 1 && typeof kids[0] !== 'string' && kids[0].tag === 'img')
      nodes.push({ tag: 'figure', children: [kids[0]] });
    else nodes.push({ tag: 'p', children: kids });
  }
  return nodes;
}

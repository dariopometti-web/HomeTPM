/**
 * HomeTPM 1.1 · Pure Markdown parsing helpers (no JSX, no RN imports).
 * Kept in isolation so we can unit-test the grammar without React Native.
 */

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'bold'; v: string }
  | { t: 'italic'; v: string }
  | { t: 'code'; v: string };

export type Block =
  | { t: 'p'; lines: string[] }
  | { t: 'ul'; items: string[] }
  | { t: 'ol'; items: string[] };

const INLINE_RE = /(\*\*[^*\n]+?\*\*)|(\*[^*\n]+?\*)|(_[^_\n]+?_)|(`[^`\n]+?`)/g;

export function parseInline(line: string): Inline[] {
  const out: Inline[] = [];
  let idx = 0;
  let m: RegExpExecArray | null;
  INLINE_RE.lastIndex = 0;
  while ((m = INLINE_RE.exec(line)) !== null) {
    if (m.index > idx) out.push({ t: 'text', v: line.slice(idx, m.index) });
    if (m[1]) out.push({ t: 'bold', v: m[1].slice(2, -2) });
    else if (m[2]) out.push({ t: 'italic', v: m[2].slice(1, -1) });
    else if (m[3]) out.push({ t: 'italic', v: m[3].slice(1, -1) });
    else if (m[4]) out.push({ t: 'code', v: m[4].slice(1, -1) });
    idx = m.index + m[0].length;
  }
  if (idx < line.length) out.push({ t: 'text', v: line.slice(idx) });
  return out;
}

export function parseBlocks(src: string): Block[] {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let ul: string[] = [];
  let ol: string[] = [];

  const flushParagraph = () => {
    if (paragraph.length) {
      blocks.push({ t: 'p', lines: paragraph });
      paragraph = [];
    }
  };
  const flushUl = () => {
    if (ul.length) { blocks.push({ t: 'ul', items: ul }); ul = []; }
  };
  const flushOl = () => {
    if (ol.length) { blocks.push({ t: 'ol', items: ol }); ol = []; }
  };

  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line.trim() === '') {
      flushParagraph(); flushUl(); flushOl();
      continue;
    }
    const bullet = /^[-*]\s+(.+)$/.exec(line);
    if (bullet) {
      flushParagraph(); flushOl();
      ul.push(bullet[1]);
      continue;
    }
    const num = /^(\d{1,4})\.\s+(.+)$/.exec(line);
    if (num) {
      flushParagraph(); flushUl();
      ol.push(num[2]);
      continue;
    }
    const heading = /^#{1,6}\s+(.+)$/.exec(line);
    if (heading) {
      flushParagraph(); flushUl(); flushOl();
      blocks.push({ t: 'p', lines: [`**${heading[1]}**`] });
      continue;
    }
    flushUl(); flushOl();
    paragraph.push(line);
  }
  flushParagraph(); flushUl(); flushOl();
  return blocks;
}

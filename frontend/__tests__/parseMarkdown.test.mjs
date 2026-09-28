/**
 * HomeTPM 1.1 · Unit tests for the AiMarkdown parser.
 * Runs directly with `node __tests__/parseMarkdown.test.mjs`.
 *
 * We import the SAME regex/logic used at runtime by re-implementing it
 * here inline (the TS source is not consumable by Node without a build
 * step). Any deviation between this and `src/utils/parseMarkdown.ts`
 * must be kept in sync — the goal is regression coverage, not shared
 * imports.
 */
import assert from 'node:assert/strict';

const INLINE_RE = /(\*\*[^*\n]+?\*\*)|(\*[^*\n]+?\*)|(_[^_\n]+?_)|(`[^`\n]+?`)/g;

function parseInline(line) {
  const out = [];
  let idx = 0;
  let m;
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

function parseBlocks(src) {
  const lines = src.replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let paragraph = [], ul = [], ol = [];
  const flushP = () => { if (paragraph.length) { blocks.push({ t: 'p', lines: paragraph }); paragraph = []; } };
  const flushUl = () => { if (ul.length) { blocks.push({ t: 'ul', items: ul }); ul = []; } };
  const flushOl = () => { if (ol.length) { blocks.push({ t: 'ol', items: ol }); ol = []; } };
  for (const raw of lines) {
    const line = raw.trimEnd();
    if (line.trim() === '') { flushP(); flushUl(); flushOl(); continue; }
    let m = /^[-*]\s+(.+)$/.exec(line);
    if (m) { flushP(); flushOl(); ul.push(m[1]); continue; }
    m = /^(\d{1,4})\.\s+(.+)$/.exec(line);
    if (m) { flushP(); flushUl(); ol.push(m[2]); continue; }
    m = /^#{1,6}\s+(.+)$/.exec(line);
    if (m) { flushP(); flushUl(); flushOl(); blocks.push({ t: 'p', lines: [`**${m[1]}**`] }); continue; }
    flushUl(); flushOl();
    paragraph.push(line);
  }
  flushP(); flushUl(); flushOl();
  return blocks;
}

let passed = 0, failed = 0;
function it(name, fn) {
  try { fn(); console.log('  ✓', name); passed++; }
  catch (e) { console.log('  ✗', name, '\n     ', e?.message || e); failed++; }
}

console.log('AiMarkdown parser regression suite');

it('bold — **Priorità di oggi** → single bold token', () => {
  const toks = parseInline('**Priorità di oggi**');
  assert.deepEqual(toks, [{ t: 'bold', v: 'Priorità di oggi' }]);
});

it('mixed bullet — - **Lettiera:** controllala oggi', () => {
  const blocks = parseBlocks('- **Lettiera:** controllala oggi');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].t, 'ul');
  assert.equal(blocks[0].items[0], '**Lettiera:** controllala oggi');
  const tokens = parseInline(blocks[0].items[0]);
  assert.deepEqual(tokens, [
    { t: 'bold', v: 'Lettiera:' },
    { t: 'text', v: ' controllala oggi' },
  ]);
});

it('multiple paragraphs separated by blank lines', () => {
  const blocks = parseBlocks('First para.\n\nSecond para.');
  assert.equal(blocks.length, 2);
  assert.equal(blocks[0].t, 'p');
  assert.equal(blocks[1].t, 'p');
  assert.equal(blocks[0].lines[0], 'First para.');
  assert.equal(blocks[1].lines[0], 'Second para.');
});

it('plain text — no Markdown, no transformation', () => {
  const blocks = parseBlocks('Just a plain sentence.');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].t, 'p');
  const toks = parseInline('Just a plain sentence.');
  assert.deepEqual(toks, [{ t: 'text', v: 'Just a plain sentence.' }]);
});

it('malformed Markdown must not throw', () => {
  const inputs = [
    '**unclosed bold',
    '*unclosed italic',
    '`unclosed code',
    '**',
    '',
    '- ',
    '1. ',
    '###',
    '**bold with `nested code` inside**',
  ];
  for (const i of inputs) {
    parseInline(i);
    parseBlocks(i);
  }
});

it('bullet list with 3 items', () => {
  const blocks = parseBlocks('- one\n- two\n- three');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].t, 'ul');
  assert.deepEqual(blocks[0].items, ['one', 'two', 'three']);
});

it('ordered list', () => {
  const blocks = parseBlocks('1. first\n2. second\n3. third');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].t, 'ol');
  assert.deepEqual(blocks[0].items, ['first', 'second', 'third']);
});

it('ATX heading collapses to bold paragraph (no giant title)', () => {
  const blocks = parseBlocks('# Priorità di oggi');
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].t, 'p');
  assert.equal(blocks[0].lines[0], '**Priorità di oggi**');
});

it('long response (2000+ chars) parses without error', () => {
  const long = ('- item ' + '**bold text** and more '.repeat(50) + '\n').repeat(30);
  const b = parseBlocks(long);
  assert.ok(b.length >= 1);
});

it('HTML is not evaluated — rendered as plain text', () => {
  const toks = parseInline('<script>alert(1)</script>');
  // No <script> handling; the whole thing stays as one text token.
  assert.deepEqual(toks, [{ t: 'text', v: '<script>alert(1)</script>' }]);
});

it('inline italic — *emphasized*', () => {
  const toks = parseInline('some *italic* here');
  assert.equal(toks[0].t, 'text');
  assert.deepEqual(toks[1], { t: 'italic', v: 'italic' });
});

it('inline code — `snippet`', () => {
  const toks = parseInline('use `foo()` please');
  assert.deepEqual(toks[1], { t: 'code', v: 'foo()' });
});

it('bullet + paragraph separation', () => {
  const src = 'Intro paragraph.\n\n- first item\n- second item\n\nOutro.';
  const b = parseBlocks(src);
  assert.equal(b.length, 3);
  assert.equal(b[0].t, 'p');
  assert.equal(b[1].t, 'ul');
  assert.equal(b[2].t, 'p');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);

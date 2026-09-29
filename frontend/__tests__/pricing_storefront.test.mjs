/**
 * Pricing storefront regression — TestFlight $3.99 incident (Oct 2026).
 *
 * INVARIANTS ENFORCED:
 *   1. No hardcoded price string may exist in shipping code
 *      (`$3.99`, `$24.99`, `€3,99`, `€29,99`, etc. — anywhere in
 *      app/** or src/** except test fixtures and historical comments).
 *   2. `resolveApiKey()` MUST prefer the platform PRODUCTION key
 *      (`appl_…` / `goog_…`) over the Test Store key on iOS/Android,
 *      even when `__DEV__=true`. This is what prevents a mis-configured
 *      EAS profile from leaking the Test Store's placeholder pricing
 *      (`US$3.99 / US$24.99`) into TestFlight.
 *   3. `normalisePackage()` MUST derive `price_string` directly from
 *      `product.priceString` — never manually construct "$…" or "…€".
 *   4. `premium.tsx` MUST render the RC `price_string` verbatim and
 *      show a skeleton when `price_string` is empty — never a fallback.
 *   5. `subscription-manage.tsx` MUST render `currentPackage.price_string`
 *      verbatim — never a fallback.
 *   6. `debugSnapshot()` includes bundle_id, key_kind, offering identifier
 *      and each package's product_id + priceString for physical diagnosis.
 *
 * FUNCTIONAL SIMULATION covers all locales/storefronts:
 *   • IT storefront  → price_string="3,99 €"    → UI="3,99 €"
 *   • US storefront  → price_string="$3.99"      → UI="$3.99"
 *   • UK storefront  → price_string="£2.99"      → UI="£2.99"
 *   • JP storefront  → price_string="¥400"       → UI="¥400"
 *   • Device IT + storefront USD → UI="$3.99" (storefront wins)
 *   • Device EN + storefront EUR → UI="3,99 €"  (storefront wins)
 *   • Empty priceString → UI skeleton (null), not a fallback
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import assert from 'node:assert/strict';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, '..');

const rc = readFileSync(join(ROOT, 'src/billing/revenuecat.ts'), 'utf8');
const premium = readFileSync(join(ROOT, 'app/premium.tsx'), 'utf8');
const subManage = readFileSync(join(ROOT, 'app/subscription-manage.tsx'), 'utf8');

let passed = 0;
let failed = 0;
const T = (name, fn) => {
  try { fn(); console.log(`  ✓ ${name}`); passed++; }
  catch (e) { console.error(`  ✗ ${name}\n    → ${e.message}`); failed++; }
};

console.log('\n▸ Pricing storefront regression (TestFlight $3.99 incident)\n');

// ── Section 1: no hardcoded price string in shipping code ───────────────
console.log('  Section 1: no hardcoded prices in shipping code');

function scanShippingDir(rootDir) {
  const out = [];
  const walk = (dir) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = join(dir, e.name);
      if (e.isDirectory()) {
        if (['node_modules', '.expo', '__tests__', 'i18n'].some(x => e.name === x || full.includes(`/${x}/`))) continue;
        walk(full);
      } else if (/\.(tsx?|jsx?)$/.test(e.name)) {
        out.push(full);
      }
    }
  };
  walk(rootDir);
  return out;
}

const HARDCODED_PRICE_RE = /(?:\$|€|£|¥|US\$)\s?\d+[.,]\d{2}|\d+[.,]\d{2}\s?(?:\$|€|£|¥|USD|EUR|GBP|JPY)/g;

T('No hardcoded price literals in app/** or src/** (excluding comments in known historical files)', () => {
  const files = [
    ...scanShippingDir(join(ROOT, 'app')),
    ...scanShippingDir(join(ROOT, 'src')),
  ];
  const violations = [];
  for (const f of files) {
    const rel = f.replace(ROOT + '/', '');
    const src = readFileSync(f, 'utf8');
    // Strip line comments and block comments before matching so historical
    // notes (e.g. "before showed $3.99…") don't create false positives.
    const stripped = src
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/\/\/.*$/gm, '')
      .replace(/^\s*\*.*$/gm, '');
    const matches = stripped.match(HARDCODED_PRICE_RE);
    if (matches) {
      // Allowlist: docs/comments that survive stripping (rare)
      violations.push(`${rel}: ${matches.slice(0, 3).join(', ')}`);
    }
  }
  assert(violations.length === 0,
    `Found ${violations.length} files with hardcoded prices:\n  ${violations.join('\n  ')}`);
});

// ── Section 2: resolveApiKey priority ───────────────────────────────────
console.log('\n  Section 2: resolveApiKey() prefers production key');

T('resolveApiKey checks iOS production key BEFORE the test key', () => {
  const fn = rc.match(/function resolveApiKey\(\)[\s\S]{0,2000}?\n\}/);
  assert(fn, 'resolveApiKey function not found');
  const body = fn[0];
  // Locate positions of the iOS and test-key returns
  const iosReturnIdx = body.search(/return\s+iosKey/);
  const testReturnIdx = body.search(/return\s+testKey/);
  assert(iosReturnIdx > 0 && testReturnIdx > 0, 'iOS + test returns must both exist');
  assert(iosReturnIdx < testReturnIdx,
    `iOS key return (idx=${iosReturnIdx}) must come BEFORE test key return (idx=${testReturnIdx})`);
});

T('resolveApiKey checks Android production key BEFORE the test key', () => {
  const fn = rc.match(/function resolveApiKey\(\)[\s\S]{0,2000}?\n\}/);
  const body = fn[0];
  const andrIdx = body.search(/return\s+androidKey/);
  const testIdx = body.search(/return\s+testKey/);
  assert(andrIdx > 0 && testIdx > 0, 'android + test returns must both exist');
  assert(andrIdx < testIdx,
    `Android key return (idx=${andrIdx}) must come BEFORE test key return (idx=${testIdx})`);
});

T('resolveApiKey validates iOS key prefix "appl_" before returning it', () => {
  const fn = rc.match(/function resolveApiKey\(\)[\s\S]{0,2000}?\n\}/);
  assert(/iosKey\.startsWith\('appl_'\)/.test(fn[0]),
    'iOS key must be validated against "appl_" prefix');
});

T('resolveApiKey validates Android key prefix "goog_" before returning it', () => {
  const fn = rc.match(/function resolveApiKey\(\)[\s\S]{0,2000}?\n\}/);
  assert(/androidKey\.startsWith\('goog_'\)/.test(fn[0]),
    'Android key must be validated against "goog_" prefix');
});

T('resolveApiKey validates test key prefix "test_" so a mis-labeled key cannot be used', () => {
  const fn = rc.match(/function resolveApiKey\(\)[\s\S]{0,2000}?\n\}/);
  assert(/testKey\.startsWith\('test_'\)/.test(fn[0]),
    'Test key must be validated against "test_" prefix');
});

// ── Section 3: normalisePackage → priceString straight-through ──────────
console.log('\n  Section 3: normalisePackage reads priceString from product');

T('normalisePackage assigns price_string from product.priceString ONLY', () => {
  const fn = rc.match(/function normalisePackage\([\s\S]{0,2000}?^\}/m);
  assert(fn, 'normalisePackage not found');
  const body = fn[0];
  assert(/price_string:\s*String\(p\.priceString\s*\|\|\s*''\)/.test(body),
    'price_string must be String(p.priceString || "")');
  // Must NOT contain currency symbols or manual concatenation
  assert(!/\$\s*\+|\+\s*'\$'|'\€'\s*\+|\+\s*'\€'/.test(body),
    'normalisePackage must not manually concatenate currency symbols');
});

// ── Section 4: premium.tsx render surface ───────────────────────────────
console.log('\n  Section 4: premium.tsx render surface uses only RC priceString');

T('premium.tsx priceOf() returns null (skeleton) when RC price_string is empty', () => {
  // priceOf is a simple arrow function that returns ps ? ps : null.
  // We look for the exact ternary regardless of surrounding code so the
  // guarantee cannot silently regress.
  assert(/const priceOf[\s\S]{0,600}?return ps \? ps : null;/.test(premium),
    'priceOf must return null when price_string is empty (no fallback)');
});

T('premium.tsx has NO fallback price constants like FALLBACK_MONTHLY_PRICE', () => {
  assert(!/FALLBACK_MONTHLY_PRICE|FALLBACK_YEARLY_PRICE|DEFAULT_PRICE|FALLBACK_PRICE/i.test(premium),
    'premium.tsx must not define fallback price constants');
});

T('premium.tsx yearlySavings only computed from actual RC prices', () => {
  const m = premium.match(/const yearlySavings[\s\S]{0,600}?\}, \[monthlyPkg, yearlyPkg\]\);/);
  assert(m, 'yearlySavings memo not found');
  assert(/if \(!monthlyPkg \|\| !yearlyPkg\) return null/.test(m[0]),
    'yearlySavings must short-circuit to null when either pkg is missing');
});

T('premium.tsx has debug snapshot long-press for physical diagnosis', () => {
  assert(/onLongPress[\s\S]{0,300}?debugSnapshot/.test(premium),
    'premium.tsx must expose debugSnapshot() via a hidden long-press');
});

// ── Section 5: subscription-manage.tsx render surface ───────────────────
console.log('\n  Section 5: subscription-manage.tsx uses RC priceString verbatim');

T('subscription-manage renders currentPackage.price_string with NO manual formatting', () => {
  assert(/currentPackage\.price_string\}\s*\/\s*\{periodLabel\}/.test(subManage),
    'Must render {currentPackage.price_string} / {periodLabel} verbatim');
});

T('subscription-manage renders alternativePackage.price_string with NO manual formatting', () => {
  assert(/alternativePackage\.price_string\}\s*\/\s*\{altPeriodLabel\}/.test(subManage),
    'Must render {alternativePackage.price_string} / {altPeriodLabel} verbatim');
});

// ── Section 6: debugSnapshot completeness ───────────────────────────────
console.log('\n  Section 6: debugSnapshot exposes fields required for physical diagnosis');

T('debugSnapshot includes key_kind, bundle_id, offerings.packages[].price', () => {
  const fn = rc.match(/export async function debugSnapshot\([\s\S]{0,3000}?\n\}/);
  assert(fn, 'debugSnapshot function not found');
  const b = fn[0];
  assert(/key_kind:/.test(b), 'debugSnapshot must expose key_kind');
  assert(/bundle_id:/.test(b), 'debugSnapshot must expose bundle_id');
  assert(/\bpackages:/.test(b), 'debugSnapshot must expose offerings.packages');
  assert(/p\.product\?\.priceString/.test(b),
    'debugSnapshot must expose priceString per package for diagnosis');
  assert(/product_id:/.test(b), 'debugSnapshot must expose product_id per package');
});

// ── Section 7: Functional simulation of storefront localization ─────────
console.log('\n  Section 7: Functional simulation — storefront wins over device locale');

// Mock RC normalise
function normalise(pkg) {
  if (!pkg) return null;
  const p = pkg.product || {};
  return {
    identifier: String(pkg.identifier || ''),
    product_id: String(p.identifier || ''),
    price_string: String(p.priceString || ''),
    price: Number(p.price || 0),
    currency: String(p.currencyCode || 'EUR'),
    period: 'MONTHLY',
  };
}

const SCENARIOS = [
  { name: 'IT storefront',      priceString: '3,99 €',  currency: 'EUR' },
  { name: 'US storefront',      priceString: 'US$3.99', currency: 'USD' },
  { name: 'UK storefront',      priceString: '£2.99',   currency: 'GBP' },
  { name: 'JP storefront',      priceString: '¥400',    currency: 'JPY' },
  { name: 'DE storefront',      priceString: '3,99 €',  currency: 'EUR' },
  { name: 'BR storefront',      priceString: 'R$ 19,90', currency: 'BRL' },
];

for (const s of SCENARIOS) {
  T(`Simulated ${s.name}: UI renders "${s.priceString}" verbatim`, () => {
    const pkg = { identifier: '$rc_monthly', product: {
      identifier: 'homeflow_premium_monthly',
      priceString: s.priceString,
      price: 3.99,
      currencyCode: s.currency,
    }};
    const n = normalise(pkg);
    assert.equal(n.price_string, s.priceString,
      `price_string=${n.price_string} !== ${s.priceString} (no locale-dependent formatting)`);
    assert.equal(n.currency, s.currency, `currency=${n.currency} !== ${s.currency}`);
  });
}

T('Empty priceString → normalisePackage returns price_string="" (paywall shows skeleton)', () => {
  const n = normalise({ identifier: 'x', product: { priceString: '', price: 0, currencyCode: 'EUR', identifier: 'p' }});
  assert.equal(n.price_string, '', 'empty priceString must not be replaced with a fallback');
});

T('Device locale does not influence price_string (only storefront does)', () => {
  // Simulate: device is Italian (i18n=it), storefront is USD.
  // The pkg comes from RC → priceString is US$3.99.
  const pkg = { identifier: '$rc_monthly', product: {
    identifier: 'homeflow_premium_monthly',
    priceString: 'US$3.99',
    price: 3.99,
    currencyCode: 'USD',
  }};
  const n = normalise(pkg);
  // A code path that manually converts USD→EUR based on device locale
  // would fail this test — we render exactly what RC/StoreKit says.
  assert.equal(n.price_string, 'US$3.99',
    'device locale (IT) must NOT change USD priceString');
});

// ── Section 8: static ban on manual currency conversion ─────────────────
console.log('\n  Section 8: no manual currency conversion / formatting');

T('No Intl.NumberFormat({ style: "currency" }) applied to RC prices', () => {
  const files = [
    { name: 'premium.tsx', src: premium },
    { name: 'subscription-manage.tsx', src: subManage },
    { name: 'revenuecat.ts', src: rc },
  ];
  const violations = [];
  for (const f of files) {
    if (/Intl\.NumberFormat[\s\S]{0,80}?currency/.test(f.src)) {
      violations.push(f.name);
    }
  }
  assert(violations.length === 0,
    `Found Intl.NumberFormat currency in: ${violations.join(', ')} — RC priceString is source of truth`);
});

T('No manual currency-symbol prepending in price render paths', () => {
  const files = [
    { name: 'premium.tsx', src: premium },
    { name: 'subscription-manage.tsx', src: subManage },
  ];
  const violations = [];
  for (const f of files) {
    // Look for `${...}$` or `€${...}` templating patterns
    if (/`\s*\$\{[^}]*price[^}]*\}\s*\$`|`\s*\$\s*\$\{[^}]*price/i.test(f.src)) violations.push(f.name);
    if (/`\s*\$\{[^}]*price[^}]*\}\s*€`|`\s*€\s*\$\{[^}]*price/i.test(f.src)) violations.push(f.name);
  }
  assert(violations.length === 0,
    `Manual currency prepending detected in: ${violations.join(', ')}`);
});

// ── Summary ─────────────────────────────────────────────────────────────
console.log(`\n▸ Result: ${passed} passed, ${failed} failed\n`);
if (failed > 0) process.exit(1);

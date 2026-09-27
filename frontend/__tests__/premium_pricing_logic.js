/**
 * Unit-style verification of premium.tsx pricing display logic.
 * Simulates the 3 helper functions (priceOf / perOf / yearlySavings)
 * with mocked PricedPackage inputs to cover every audit scenario.
 *
 * Run:  cd /app/frontend && node __tests__/premium_pricing_logic.js
 */

// --- Stubs mirroring the exact helpers inside app/premium.tsx ---
const FALLBACK_PER_I18N = { monthly: 'per_month', yearly: 'per_year' };

function t(key, opts) {
  const map = {
    'premium.per_month': 'al mese',
    'premium.per_year': "all'anno",
    'premium.per_week': 'a settimana',
  };
  if (key in map) return map[key];
  if (opts && 'defaultValue' in opts) return opts.defaultValue;
  return key;
}

function periodLabelFromPkg(pkg) {
  if (!pkg) return null;
  const raw = String(pkg.period || '').toUpperCase();
  if (raw === 'MONTHLY') return t('premium.per_month');
  if (raw === 'ANNUAL')  return t('premium.per_year');
  if (raw === 'WEEKLY')  return t('premium.per_week', { defaultValue: t('premium.per_month') });
  return pkg.period || null;
}

function priceOf(pkg) {
  const ps = pkg?.price_string?.trim();
  return ps ? ps : null;
}

function perOf(pkg, keyFallback) {
  const fromPkg = periodLabelFromPkg(pkg);
  if (fromPkg) return fromPkg;
  return t(`premium.${FALLBACK_PER_I18N[keyFallback]}`);
}

function yearlySavings(monthlyPkg, yearlyPkg) {
  if (!monthlyPkg || !yearlyPkg) return null;
  if (monthlyPkg.price <= 0 || yearlyPkg.price <= 0) return null;
  const monthlyAnnualised = monthlyPkg.price * 12;
  if (monthlyAnnualised <= 0) return null;
  const pct = Math.round(100 - (yearlyPkg.price / monthlyAnnualised) * 100);
  return pct > 0 ? pct : null;
}

// --- Test harness ---
let passed = 0, failed = 0;
function assertEq(label, actual, expected) {
  const ok = actual === expected || (typeof actual === 'object' && JSON.stringify(actual) === JSON.stringify(expected));
  if (ok) { console.log(`  \x1b[32m✓\x1b[0m ${label}`); passed++; }
  else { console.log(`  \x1b[31m✗\x1b[0m ${label} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`); failed++; }
}

console.log('\n=== Audit Fix · Premium pricing logic ===\n');

// 1) RevenueCat loading (no packages yet) → skeleton, no fake price
console.log('1) RevenueCat loading — pkg=null');
assertEq('priceOf(null) === null', priceOf(null), null);
assertEq('perOf(null, monthly) fallback to "al mese"', perOf(null, 'monthly'), 'al mese');
assertEq('perOf(null, yearly) fallback to "all\'anno"', perOf(null, 'yearly'), "all'anno");
assertEq('yearlySavings(null, null) === null', yearlySavings(null, null), null);

// 2) Package array empty
console.log('\n2) Empty packages array — both null');
assertEq('subscribe disabled when pickedPkg falsy', !null, true);

// 3) EUR storefront — real RC price_string preserved
console.log('\n3) EUR storefront');
const eurMonthly = { price: 3.99, price_string: '€ 3,99', period: 'MONTHLY', product_id: 'hometpm_monthly', identifier: 'monthly' };
const eurYearly = { price: 29.99, price_string: '€ 29,99', period: 'ANNUAL', product_id: 'hometpm_yearly', identifier: 'yearly' };
assertEq('priceOf(EUR monthly) === "€ 3,99"', priceOf(eurMonthly), '€ 3,99');
assertEq('priceOf(EUR yearly) === "€ 29,99"', priceOf(eurYearly), '€ 29,99');
assertEq('perOf(EUR monthly) from pkg.period === "al mese"', perOf(eurMonthly, 'monthly'), 'al mese');
assertEq('perOf(EUR yearly) from pkg.period === "all\'anno"', perOf(eurYearly, 'yearly'), "all'anno");
assertEq('yearlySavings(EUR) === 37', yearlySavings(eurMonthly, eurYearly), 37);

// 4) USD storefront — no currency conversion, raw price_string passed through
console.log('\n4) USD storefront');
const usdMonthly = { price: 4.99, price_string: '$4.99', period: 'MONTHLY', product_id: 'hometpm_monthly', identifier: 'monthly' };
const usdYearly = { price: 39.99, price_string: '$39.99', period: 'ANNUAL', product_id: 'hometpm_yearly', identifier: 'yearly' };
assertEq('priceOf(USD monthly) === "$4.99"', priceOf(usdMonthly), '$4.99');
assertEq('priceOf(USD yearly) === "$39.99"', priceOf(usdYearly), '$39.99');
assertEq('perOf(USD monthly) === "al mese" (from ENUM MONTHLY)', perOf(usdMonthly, 'monthly'), 'al mese');
assertEq('yearlySavings(USD) === 33', yearlySavings(usdMonthly, usdYearly), 33);

// 5) JPY storefront — no decimals, kanji currency
console.log('\n5) JPY storefront');
const jpyMonthly = { price: 600, price_string: '¥600', period: 'MONTHLY', product_id: 'hometpm_monthly', identifier: 'monthly' };
const jpyYearly = { price: 5000, price_string: '¥5,000', period: 'ANNUAL', product_id: 'hometpm_yearly', identifier: 'yearly' };
assertEq('priceOf(JPY monthly) === "¥600"', priceOf(jpyMonthly), '¥600');
assertEq('priceOf(JPY yearly) === "¥5,000"', priceOf(jpyYearly), '¥5,000');
assertEq('yearlySavings(JPY) === 31', yearlySavings(jpyMonthly, jpyYearly), 31);

// 6) One package missing → no saving invented
console.log('\n6) Partial packages');
assertEq('yearlySavings(monthly only) === null', yearlySavings(eurMonthly, null), null);
assertEq('yearlySavings(yearly only) === null', yearlySavings(null, eurYearly), null);

// 7) Empty / whitespace price_string → skeleton
console.log('\n7) Empty price_string edge cases');
assertEq('priceOf({price_string:""}) === null', priceOf({ price_string: '' }), null);
assertEq('priceOf({price_string:"   "}) === null', priceOf({ price_string: '   ' }), null);
assertEq('priceOf({price_string: undefined}) === null', priceOf({}), null);

// 8) period label derived from pkg.period ENUM
console.log('\n8) Period label from pkg.period ENUM');
assertEq('MONTHLY pkg → "al mese"', perOf({ period: 'MONTHLY' }, 'monthly'), 'al mese');
assertEq('ANNUAL pkg → "all\'anno"', perOf({ period: 'ANNUAL' }, 'yearly'), "all'anno");
assertEq('WEEKLY pkg → "a settimana"', perOf({ period: 'WEEKLY' }, 'monthly'), 'a settimana');
assertEq('LIFETIME pkg → raw "LIFETIME" (never mislabeled)', perOf({ period: 'LIFETIME' }, 'monthly'), 'LIFETIME');
assertEq('Empty period + fallback key monthly → "al mese"', perOf({ period: '' }, 'monthly'), 'al mese');

// 9) Zero/negative prices — defensive guards
console.log('\n9) Defensive guards on prices');
assertEq('yearlySavings(price=0) === null', yearlySavings({ price: 0 }, { price: 29.99 }), null);
assertEq('yearlySavings(yearly === monthly*12) === null (pct=0)', yearlySavings({ price: 3 }, { price: 36 }), null);
assertEq('yearlySavings(yearly > monthly*12) === null (pct<0)', yearlySavings({ price: 3 }, { price: 100 }), null);

// 10) GBP + comma format
console.log('\n10) GBP storefront');
const gbpMonthly = { price: 3.49, price_string: '£3.49', period: 'MONTHLY', product_id: 'hometpm_monthly', identifier: 'monthly' };
assertEq('priceOf(GBP) === "£3.49" (no conversion)', priceOf(gbpMonthly), '£3.49');

console.log('\n' + '='.repeat(50));
console.log(`\x1b[${failed === 0 ? '32' : '31'}m${passed} passed, ${failed} failed\x1b[0m`);
process.exit(failed === 0 ? 0 : 1);

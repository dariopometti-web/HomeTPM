#!/usr/bin/env python3
"""Scan the frontend for t('...') calls and flag keys not present in
either it.json or en.json. Complements i18n_audit.py which compares
the JSON files against each other.

Notes:
- Reports keys used in code that don't resolve in EITHER language.
- Ignores dynamic keys (t(`... ${x}`) or t(variable)) as we can't
  statically resolve them; those are flagged separately at count only.
"""
import json, os, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
LOC_DIR = ROOT / 'src' / 'i18n' / 'locales'


def flatten(prefix, obj, out):
    for k, v in obj.items():
        key = f"{prefix}.{k}" if prefix else k
        if isinstance(v, dict):
            flatten(key, v, out)
        else:
            out[key] = v


def load_flat(lang):
    with open(LOC_DIR / f'{lang}.json', encoding='utf-8') as fh:
        d = json.load(fh)
    flat = {}
    flatten('', d, flat)
    return flat


T_CALL = re.compile(r"""t\(\s*['"]([a-zA-Z0-9_.]+)['"]""")
T_DYN = re.compile(r"""t\(\s*[`\$]""")


def scan_files():
    used = {}
    dynamic = 0
    for base in ('app', 'src'):
        base_path = ROOT / base
        if not base_path.exists():
            continue
        for p in base_path.rglob('*'):
            if not p.is_file() or p.suffix not in ('.ts', '.tsx'):
                continue
            if 'node_modules' in p.parts or '.expo' in p.parts:
                continue
            txt = p.read_text(encoding='utf-8', errors='ignore')
            for m in T_CALL.finditer(txt):
                key = m.group(1)
                used.setdefault(key, []).append(str(p.relative_to(ROOT)))
            dynamic += len(T_DYN.findall(txt))
    return used, dynamic


def main():
    it = load_flat('it')
    en = load_flat('en')
    used, dynamic = scan_files()
    print(f"Static t('...') calls: {len(used)} unique keys, {sum(len(v) for v in used.values())} occurrences")
    print(f"Dynamic t(`...`)/t(var) calls (uncheckable): {dynamic}")

    # Plural rule keys we consider valid if base or _one/_other exist.
    def resolves(key):
        if key in it or key in en:
            return True
        # plural aliases
        for suf in ('_one', '_other', '_zero', '_few', '_many'):
            if (key + suf) in it or (key + suf) in en:
                return True
        # nested plural: sometimes callers query `xxx.count_one` from `xxx`
        return False

    missing = sorted(k for k in used if not resolves(k))
    if missing:
        print(f"\n❌ Keys used in code but NOT present in it.json/en.json ({len(missing)}):")
        for k in missing:
            files = sorted(set(used[k]))[:2]
            print(f"  {k}   ({', '.join(files)})")
    else:
        print("\n✅ Every static t() key resolves in at least one baseline locale.")

    return 0 if not missing else 1


if __name__ == '__main__':
    sys.exit(main())

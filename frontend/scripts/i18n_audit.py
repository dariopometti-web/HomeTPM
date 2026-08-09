#!/usr/bin/env python3
"""i18n audit for HomeTPM locales.

- Compares IT and EN as the canonical baseline.
- Reports missing keys, extra keys, empty values, placeholder mismatches.
- Reports completeness ratio for other locales.

Placeholder syntax we care about: {{name}} (i18next).
"""
import json, os, re, sys
from pathlib import Path

LOC_DIR = Path(__file__).resolve().parent.parent / 'src' / 'i18n' / 'locales'
BASELINES = ('it', 'en')
PLACEHOLDER_RE = re.compile(r'\{\{\s*([a-zA-Z0-9_]+)\s*(?:,[^}]+)?\}\}')


def flatten(prefix, obj, out):
    for k, v in obj.items():
        key = f"{prefix}.{k}" if prefix else k
        if isinstance(v, dict):
            flatten(key, v, out)
        else:
            out[key] = v


def load(lang):
    with open(LOC_DIR / f'{lang}.json', encoding='utf-8') as fh:
        d = json.load(fh)
    flat = {}
    flatten('', d, flat)
    return flat


def placeholders(v):
    if not isinstance(v, str):
        return set()
    return set(PLACEHOLDER_RE.findall(v))


def main():
    langs = sorted(p.stem for p in LOC_DIR.glob('*.json'))
    data = {l: load(l) for l in langs}
    it, en = data['it'], data['en']

    it_keys, en_keys = set(it), set(en)
    only_it = it_keys - en_keys
    only_en = en_keys - it_keys
    common = it_keys & en_keys

    print(f"=== BASELINES ({', '.join(BASELINES)}) ===")
    print(f"IT total: {len(it_keys)}    EN total: {len(en_keys)}    common: {len(common)}")
    print(f"missing in EN (present in IT): {len(only_it)}")
    print(f"missing in IT (present in EN): {len(only_en)}")

    if only_it:
        print("\n-- keys missing in EN --")
        for k in sorted(only_it): print(f"  {k}")
    if only_en:
        print("\n-- keys missing in IT --")
        for k in sorted(only_en): print(f"  {k}")

    # empty values
    def empties(d, name):
        empty = [k for k, v in d.items() if isinstance(v, str) and not v.strip()]
        if empty:
            print(f"\n-- empty values in {name} ({len(empty)}) --")
            for k in sorted(empty): print(f"  {k}")

    empties(it, 'it')
    empties(en, 'en')

    # placeholder mismatch
    mism = []
    for k in common:
        pit, pen = placeholders(it[k]), placeholders(en[k])
        if pit != pen:
            mism.append((k, pit, pen))
    if mism:
        print(f"\n-- placeholder mismatches ({len(mism)}) --")
        for k, pit, pen in mism:
            print(f"  {k}  IT={sorted(pit)}  EN={sorted(pen)}")

    # completeness of other langs
    print("\n=== OTHER LOCALES vs IT ===")
    for l in langs:
        if l in BASELINES:
            continue
        keys = set(data[l])
        missing = it_keys - keys
        extra = keys - it_keys
        pct = 100 * (len(it_keys & keys) / max(1, len(it_keys)))
        print(f"  {l:>4}: {pct:5.1f}%   missing={len(missing)}  extra={len(extra)}")

    # exit code
    ok = not only_it and not only_en and not mism
    return 0 if ok else 1


if __name__ == '__main__':
    sys.exit(main())

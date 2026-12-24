import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import en from '../ui/locales/en.js';
import hi from '../ui/locales/hi.js';
import te from '../ui/locales/te.js';

const vars = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');
const base = (k) => k.replace(/\.(one|other)$/, '');

test('every key used in the UI exists in English', () => {
  const files = ['dashboard.js', 'popup.js', ...readdirSync('ui').filter((f) => f.endsWith('.js')).map((f) => `ui/${f}`), ...readdirSync('ui/steps').map((f) => `ui/steps/${f}`)];
  const keys = new Set(Object.keys(en).map(base));
  const missing = [];
  for (const f of files) {
    for (const m of readFileSync(f, 'utf8').matchAll(/\bt\(\s*'([a-zA-Z_.]+)'/g)) if (!keys.has(m[1])) missing.push(`${f}: ${m[1]}`);
  }
  assert.deepEqual(missing, []);
});

for (const [name, dict] of [['hi', hi], ['te', te]]) {
  test(`${name}: has every English key with the same placeholders`, () => {
    const enBase = new Map();
    for (const [k, v] of Object.entries(en)) enBase.set(base(k), vars(v));
    const have = new Map();
    for (const [k, v] of Object.entries(dict)) have.set(base(k), vars(v));
    const missing = [...enBase.keys()].filter((k) => !have.has(k));
    const extra = [...have.keys()].filter((k) => !enBase.has(k));
    const wrong = [...enBase].filter(([k, v]) => have.has(k) && have.get(k) !== v).map(([k]) => k);
    assert.deepEqual({ missing, extra, wrong }, { missing: [], extra: [], wrong: [] });
  });
}

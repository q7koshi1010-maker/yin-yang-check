/* additives-verified.json（反証官の確定版）を検証して additive-levels.json に整形出力する。
 * 使い方: node scripts/compile_additive_dict.mjs
 * - 各エントリから {name, match, level, reason, source} のみ採用（検証用フィールドは落とす）
 * - level ∈ {高,中,低} を検証。FORCE_ONE(★1)系のキー混入を検出。match非空・name必須を検証。
 * - 直下とdist-webの両方へ書き出し。
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// FORCE_ONE(★1)キーの唯一の正は score-engine.js。副作用ロードして流用する。
await import(pathToFileURL(path.resolve('score-engine.js')).href);
const FORCE_KEYS = globalThis.ScoreEngine.FORCE_ONE.map(f => f.key);
const LEVELS = ['高', '中', '低'];

const src = JSON.parse(fs.readFileSync('additives-verified.json', 'utf8'));
const list = src.additives || src; // {additives:[...]} か配列か両対応
if (!Array.isArray(list)) { console.error('入力が配列でない'); process.exit(1); }

console.log('入力エントリ数:', list.length);
console.log('先頭エントリのキー:', Object.keys(list[0] || {}).join(', '));

const issues = [];
const seen = new Set();
const out = [];
for (const e of list) {
  const name = e.name;
  const match = e.match;
  const level = e.level;
  if (!name) { issues.push('name欠落: ' + JSON.stringify(e).slice(0, 60)); continue; }
  if (!Array.isArray(match) || match.length === 0) { issues.push('match空: ' + name); continue; }
  if (!LEVELS.includes(level)) { issues.push(`level不正(${level}): ${name}`); continue; }
  // FORCE_ONE 混入チェック
  const bad = match.find(k => FORCE_KEYS.some(fk => String(k).includes(fk)));
  if (bad) { issues.push(`FORCE_ONE混入(${bad}): ${name} → 除外`); continue; }
  // name重複チェック
  if (seen.has(name)) { issues.push('name重複→スキップ: ' + name); continue; }
  seen.add(name);
  out.push({ name, match, level, reason: e.reason || '', source: e.source || '' });
}

const counts = out.reduce((a, x) => (a[x.level] = (a[x.level] || 0) + 1, a), {});
const json = {
  updated: '2026-06-23',
  source: '越さんの加工食品診断士データ（渡辺雄二／加工食品診断士養成講座／添加物書籍データ）。tr-リサーチャー下書き→tr-反証官検証→越さん監修',
  additives: out,
};
const text = JSON.stringify(json, null, 2) + '\n';
fs.writeFileSync('additive-levels.json', text);
fs.writeFileSync('dist-web/additive-levels.json', text);

console.log('--- 出力 ---');
console.log('採用:', out.length, '件 / 内訳:', JSON.stringify(counts));
console.log('問題(' + issues.length + '件):');
issues.forEach(i => console.log('  -', i));
console.log('→ additive-levels.json（直下＋dist-web）に書き出し完了');

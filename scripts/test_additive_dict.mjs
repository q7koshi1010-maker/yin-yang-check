import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// ※プロジェクトルートから実行すること: node scripts/test_additive_dict.mjs
await import(pathToFileURL(path.resolve('additive-dict.js')).href);
await import(pathToFileURL(path.resolve('score-engine.js')).href);
const AD = globalThis.AdditiveDict;
const SE = globalThis.ScoreEngine;
assert.ok(AD && SE, 'AdditiveDict / ScoreEngine が globalThis に無い');

// ===== ロジックは固定フィクスチャで検証（実データの値変更に影響されない） =====
const FIX = { additives: [
  { name: 'テストA', match: ['リン酸塩', 'リン酸Na'], level: '中' },
  { name: 'テストB', match: ['乳化剤'], level: '中' },
  { name: 'テストC', match: ['調味料(アミノ酸', '調味料（アミノ酸'], level: '低' },
] };
// 部分一致・別名・辞書外null
assert.equal(AD.lookupLevel('リン酸塩(Na)', FIX), '中');
assert.equal(AD.lookupLevel('調味料(アミノ酸等)', FIX), '低');
assert.equal(AD.lookupLevel('発色剤(亜硝酸Na)', FIX), null, '辞書外はnull');
assert.equal(AD.lookupLevel('謎X', FIX), null);
// 非破壊・他フィールド保持
const input = [{ name: '乳化剤', cat: '乳化剤', level: '低', role: 'x', note: 'y' }];
const out = AD.applyAdditiveDict(input, FIX);
assert.equal(out[0].level, '中', '辞書で上書き');
assert.equal(input[0].level, '低', '元配列を破壊しない');
assert.equal(out[0].cat, '乳化剤', '他フィールド保持');
assert.equal(AD.applyAdditiveDict([{ name: '謎X', level: '低' }], FIX)[0].level, '低', '辞書外はそのまま');
// score-engine 統合（低→中で子ども★5→★4）
assert.deepEqual(SE.computeScores(AD.applyAdditiveDict([{ name: '乳化剤', level: '低' }], FIX)), { adult: 5, child: 4 });
assert.deepEqual(SE.computeScores([{ name: '乳化剤', level: '低' }]), { adult: 5, child: 5 });

// ===== 実データ additive-levels.json の妥当性検証 =====
const dict = JSON.parse(fs.readFileSync('additive-levels.json', 'utf8'));
assert.ok(Array.isArray(dict.additives) && dict.additives.length > 0, 'additives配列が空でない');
const FORCE_KEYS = ['亜硝酸', 'OPP', 'BHA', 'TBZ', 'チアベンダゾール', '赤2', '赤色2号', 'カラメル'];
const names = new Set();
for (const e of dict.additives) {
  assert.ok(e.name, 'name必須: ' + JSON.stringify(e).slice(0, 50));
  assert.ok(Array.isArray(e.match) && e.match.length > 0, 'match非空: ' + e.name);
  assert.ok(['高', '中', '低'].includes(e.level), `level∈{高,中,低}: ${e.name}=${e.level}`);
  for (const k of e.match) {
    assert.ok(!FORCE_KEYS.some(fk => String(k).includes(fk)), `FORCE_ONEキー混入禁止: ${e.name} / ${k}`);
  }
  assert.ok(!names.has(e.name), 'name重複禁止: ' + e.name);
  names.add(e.name);
}
// 実データもロジックで引ける（先頭エントリ）
const first = dict.additives[0];
assert.equal(AD.lookupLevel(first.match[0], dict), first.level, '実データ先頭が引ける');

// ===== 直下=dist-webコピー一致 =====
assert.equal(fs.readFileSync('additive-dict.js', 'utf8'), fs.readFileSync('dist-web/additive-dict.js', 'utf8'), 'additive-dict.js 不一致(cpで同期)');
assert.equal(fs.readFileSync('additive-levels.json', 'utf8'), fs.readFileSync('dist-web/additive-levels.json', 'utf8'), 'additive-levels.json 不一致(cpで同期)');

console.log('additive-dict: ALL PASS (実データ ' + dict.additives.length + '件 検証込み)');

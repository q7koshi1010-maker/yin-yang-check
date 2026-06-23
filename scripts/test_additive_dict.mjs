import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

await import(pathToFileURL(path.resolve('additive-dict.js')).href);
await import(pathToFileURL(path.resolve('score-engine.js')).href);
const AD = globalThis.AdditiveDict;
const SE = globalThis.ScoreEngine;
assert.ok(AD && SE, 'AdditiveDict / ScoreEngine が globalThis に無い');

const dict = JSON.parse(fs.readFileSync('additive-levels.json', 'utf8'));

// lookupLevel: 別名・部分一致・辞書外
assert.equal(AD.lookupLevel('ソルビン酸K', dict), '高');
assert.equal(AD.lookupLevel('リン酸塩(Na)', dict), '中');
assert.equal(AD.lookupLevel('調味料(アミノ酸等)', dict), '低');
assert.equal(AD.lookupLevel('発色剤(亜硝酸Na)', dict), null, '亜硝酸は辞書外(FORCE_ONEで処理)');
assert.equal(AD.lookupLevel('謎の添加物X', dict), null);

// applyAdditiveDict: 上書き・非破壊・他フィールド保持
const input = [{ name: '乳化剤', cat: '乳化剤', level: '低', role: 'x', note: 'y' }];
const out = AD.applyAdditiveDict(input, dict);
assert.equal(out[0].level, '中', '乳化剤は辞書で中に上書き');
assert.equal(input[0].level, '低', '元配列を破壊しない');
assert.equal(out[0].cat, '乳化剤', '他フィールドは保持');
// 辞書外はそのまま
assert.equal(AD.applyAdditiveDict([{ name: '謎X', level: '低' }], dict)[0].level, '低');

// score-engine 統合: 乳化剤(Gemini=低→辞書=中)で 子ども★5→★4 に変わる
assert.deepEqual(SE.computeScores(AD.applyAdditiveDict([{ name: '乳化剤', level: '低' }], dict)), { adult: 5, child: 4 });
assert.deepEqual(SE.computeScores([{ name: '乳化剤', level: '低' }]), { adult: 5, child: 5 }, '上書き前(低)なら両方★5');

// 直下=dist-webコピー一致
assert.equal(fs.readFileSync('additive-dict.js', 'utf8'), fs.readFileSync('dist-web/additive-dict.js', 'utf8'), 'additive-dict.js 不一致(cpで同期)');
assert.equal(fs.readFileSync('additive-levels.json', 'utf8'), fs.readFileSync('dist-web/additive-levels.json', 'utf8'), 'additive-levels.json 不一致(cpで同期)');

console.log('additive-dict: ALL PASS');

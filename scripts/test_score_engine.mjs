import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

// score-engine.js を副作用ロード（globalThis.ScoreEngine を設定）。直下が正・dist-webはコピー
await import(pathToFileURL(path.resolve('score-engine.js')).href);
const SE = globalThis.ScoreEngine;
assert.ok(SE, 'ScoreEngine が globalThis に無い');

const cs = SE.computeScores;

// 1) FORCE_ONE 6系統（亜硝酸/OPP/BHA/TBZ・チアベンダゾール/赤2・赤色2号/カラメル の代表8表記）は全て★1
for (const nm of ['亜硝酸Na', '防カビ剤(OPP)', 'BHA', '防カビ剤(TBZ)', 'チアベンダゾール', '赤色2号', '赤2', 'カラメル色素']) {
  assert.deepEqual(cs([{ name: nm, level: '高' }]), { adult: 1, child: 1 }, `${nm} は★1のはず`);
}
// 2) 誤検出しない
assert.deepEqual(cs([{ name: '赤102', level: '高' }]), { adult: 4, child: 4 }, '赤102は★1にしない');
assert.deepEqual(cs([{ name: 'BHT', level: '高' }]), { adult: 4, child: 4 }, 'BHTは★1にしない');
// 3) 通常採点: リン酸塩(中)+調味料(低) = 大人100-10-2=88→★5 / 子ども100-16-3=81→★4
assert.deepEqual(cs([{ name: 'リン酸塩', level: '中' }, { name: '調味料(アミノ酸等)', level: '低' }]), { adult: 5, child: 4 });
// 4) 無添加 = 両方★5
assert.deepEqual(cs([{ name: 'ビタミンC', level: '低' }]), { adult: 5, child: 5 });
// 5) forceOneHits は理由つき
const hits = SE.forceOneHits([{ name: 'カラメル色素', level: '中' }]);
assert.equal(hits.length, 1);
assert.match(hits[0].why, /Ⅲ・Ⅳ/);

// 6) 「直下=ソース、dist-web=コピー」が一致していること（ドリフト防止）
assert.equal(
  fs.readFileSync('score-engine.js', 'utf8'),
  fs.readFileSync('dist-web/score-engine.js', 'utf8'),
  'score-engine.js と dist-web/score-engine.js が不一致（cp で同期し直すこと）'
);
assert.equal(
  fs.readFileSync('recommendations.json', 'utf8'),
  fs.readFileSync('dist-web/recommendations.json', 'utf8'),
  'recommendations.json と dist-web/recommendations.json が不一致（cp で同期し直すこと）'
);

console.log('score-engine: ALL PASS');

import assert from 'node:assert/strict';
import fs from 'node:fs';

// 「直下=ソース、dist-web=デプロイ用コピー」の一致検査。
// 不一致になったら scripts/sync_dist.sh で同期し直すこと。
// ※プロジェクトルートから実行: node scripts/test_dist_sync.mjs

const TEXT_PAIRS = [
  ['truth-reader-web.html', 'dist-web/index.html'],
  ['score-engine.js',       'dist-web/score-engine.js'],
  ['additive-dict.js',      'dist-web/additive-dict.js'],
  ['additive-levels.json',  'dist-web/additive-levels.json'],
  ['recommendations.json',  'dist-web/recommendations.json'],
];
for (const [src, dst] of TEXT_PAIRS) {
  assert.equal(fs.readFileSync(src, 'utf8'), fs.readFileSync(dst, 'utf8'),
    `${src} と ${dst} が不一致（scripts/sync_dist.sh で同期し直すこと）`);
}

const BIN_PAIRS = ['icon-180.png', 'icon-192.png', 'icon-512.png', 'truth-reader-logo.jpg'];
for (const f of BIN_PAIRS) {
  assert.ok(fs.readFileSync(f).equals(fs.readFileSync('dist-web/' + f)),
    `${f} と dist-web/${f} が不一致（scripts/sync_dist.sh で同期し直すこと）`);
}

// manifest.json は start_url だけ意図的に異なる（直下=ローカル確認用 / dist-web=本番ルート）
const mRoot = JSON.parse(fs.readFileSync('manifest.json', 'utf8'));
const mDist = JSON.parse(fs.readFileSync('dist-web/manifest.json', 'utf8'));
assert.equal(mRoot.start_url, './truth-reader-web.html', '直下 manifest の start_url');
assert.equal(mDist.start_url, './', 'dist-web manifest の start_url');
mRoot.start_url = ''; mDist.start_url = '';
assert.deepEqual(mRoot, mDist, 'manifest.json は start_url 以外一致していること');

console.log('dist-sync: ALL PASS');

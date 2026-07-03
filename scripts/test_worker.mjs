import assert from 'node:assert/strict';
import worker from '../dist-web/_worker.js';

// _worker.js の Gemini 呼び出し前の挙動（ルーティング・入力検証）を固定する特性テスト。
// ネットワークには一切出ない。※プロジェクトルートから実行: node scripts/test_worker.mjs
const assets = { fetch: async () => new Response('static-ok') };
const env = { GEMINI_API_KEY: 'dummy-key-for-test', ASSETS: assets };
const call = (path, init) => worker.fetch(new Request('http://local.test' + path, init), env);

// 1) /api/analyze 以外は静的アセット（env.ASSETS）へ委譲
let res = await call('/', {});
assert.equal(await res.text(), 'static-ok');

// 2) GET /api/analyze → 405 method
res = await call('/api/analyze', { method: 'GET' });
assert.equal(res.status, 405);
assert.equal((await res.json()).error, 'method');

// 3) APIキー未設定 → 500 no_key
res = await worker.fetch(
  new Request('http://local.test/api/analyze', { method: 'POST', body: '{}' }),
  { ASSETS: assets });
assert.equal(res.status, 500);
assert.equal((await res.json()).error, 'no_key');

// 4) 不正JSON → 400 bad_request
res = await call('/api/analyze', { method: 'POST', body: '{oops' });
assert.equal(res.status, 400);
assert.equal((await res.json()).error, 'bad_request');

// 5) image 欠落 → 400 no_image
res = await call('/api/analyze', { method: 'POST', body: JSON.stringify({}) });
assert.equal(res.status, 400);
assert.equal((await res.json()).error, 'no_image');

// 6) body が JSON の null でも例外にせず 400 no_image を返す
res = await call('/api/analyze', { method: 'POST', body: 'null' });
assert.equal(res.status, 400);
assert.equal((await res.json()).error, 'no_image');

console.log('worker: ALL PASS');

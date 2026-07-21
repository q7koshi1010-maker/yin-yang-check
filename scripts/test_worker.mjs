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

// ここから先は Gemini 呼び出しをモックする（globalThis.fetch を差し替え。ネットワークには出ない）。
// setTimeout もモックして再試行の待ちを即消化する。
const IMG_BODY = JSON.stringify({ image: 'data:image/jpeg;base64,AAAA' });
const okGemini = (result) =>
  new Response(JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(result) }] } }] }), { status: 200 });

// 7) 混雑(503)は数秒待って再試行し、2回目で成功する
{
  const of = globalThis.fetch, ost = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => { fn(); return 0; };
  let calls = 0;
  globalThis.fetch = async () => {
    calls++;
    return calls === 1 ? new Response('overloaded', { status: 503 })
                       : okGemini({ isFood: true, name: 'テスト食品', cat: '加工品', additives: [] });
  };
  try {
    res = await call('/api/analyze', { method: 'POST', body: IMG_BODY });
    const j = await res.json();
    assert.equal(res.status, 200);
    assert.equal(j.name, 'テスト食品');
    assert.equal(calls, 2); // 1回目503→2回目成功
  } finally { globalThis.fetch = of; globalThis.setTimeout = ost; }
}

// 8) 503が続いたら本命3回＋軽量版1回を試し、overloaded(503)を返す
{
  const of = globalThis.fetch, ost = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => { fn(); return 0; };
  const urls = [];
  globalThis.fetch = async (url) => { urls.push(String(url)); return new Response('overloaded', { status: 503 }); };
  try {
    res = await call('/api/analyze', { method: 'POST', body: IMG_BODY });
    const j = await res.json();
    assert.equal(res.status, 503);
    assert.equal(j.error, 'overloaded');
    assert.equal(urls.length, 4);
    assert.ok(urls[0].includes('gemini-flash-latest'));
    assert.ok(urls[3].includes('gemini-flash-lite-latest'));
  } finally { globalThis.fetch = of; globalThis.setTimeout = ost; }
}

// 9) 本命が404(モデル廃止)なら待たずに軽量版へ切替し、成功する
{
  const of = globalThis.fetch, ost = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => { fn(); return 0; };
  const urls = [];
  globalThis.fetch = async (url) => {
    urls.push(String(url));
    // 本命(gemini-flash-latest)は404、軽量版(gemini-flash-lite-latest)は成功
    return String(url).includes('gemini-flash-latest')
      ? new Response('not found', { status: 404 })
      : okGemini({ isFood: true, name: 'フォールバック成功', cat: '加工品', additives: [] });
  };
  try {
    res = await call('/api/analyze', { method: 'POST', body: IMG_BODY });
    const j = await res.json();
    assert.equal(res.status, 200);
    assert.equal(j.name, 'フォールバック成功');
    assert.ok(urls[urls.length - 1].includes('gemini-flash-lite-latest'));
    assert.equal(urls.length, 2); // 本命(404)→軽量版(成功)。本命の無駄な再試行はしない
  } finally { globalThis.fetch = of; globalThis.setTimeout = ost; }
}

console.log('worker: ALL PASS');

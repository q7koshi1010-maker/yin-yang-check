/* ★5代替商品DBビルダー（楽天入口方式・手元で実行・本番には乗らない）
 * 流れ: 楽天を「無添加/無塩せき」等で検索 → 商品説明文の原材料をGeminiで判定 → 採点 → 大人&子ども★5のみ採用
 *      （楽天発なので販売ページURL・価格は最初から付く。原材料が説明文に無い商品は安全のため不採用）
 * 使い方:
 *   node scripts/build_recommendations.mjs               # 全ジャンル（各ジャンル★5を最大8件まで）
 *   node scripts/build_recommendations.mjs --limit 5     # 各ジャンルで残す★5の上限を変更
 *   node scripts/build_recommendations.mjs --finalize approved_candidates.json  # レビュー済みを確定出力
 * 必要:
 *   .env に GEMINI_API_KEY（必須）、RAKUTEN_APP_ID＋RAKUTEN_ACCESS_KEY（必須）
 *   ※ 楽天は「API/バックエンドサービス」型で登録し、許可IPに実行マシンのグローバルIPv4を登録すること。
 * 出力:
 *   approved_candidates.json … 越さんレビュー用の全★5候補（不要行を削ってから --finalize）
 */
import fs from 'node:fs';
import path from 'node:path';
import dns from 'node:dns';
import { pathToFileURL } from 'node:url';
import { categoryQueries, isStarFive, assembleRecoJson, CATEGORY_DEFS } from './build_helpers.mjs';

// 楽天の許可IPはIPv4で登録するため、外部APIへの接続をIPv4優先にする
dns.setDefaultResultOrder('ipv4first');

// --- .env 簡易ローダ（依存なし） ---
function loadEnv() {
  const p = path.resolve('.env');
  if (!fs.existsSync(p)) return;
  for (const line of fs.readFileSync(p, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}
loadEnv();

// score-engine を副作用ロード（直下が正・dist-webはコピー）
await import(pathToFileURL(path.resolve('score-engine.js')).href);
const SE = globalThis.ScoreEngine;

const GEMINI_MODEL = 'gemini-2.5-flash';   // _worker.js の MODEL と合わせる
// GEMINI_MODEL が廃止されて 404 になった場合の逃げ道（_worker.js の FALLBACK_MODEL と合わせる）
const GEMINI_FALLBACK_MODEL = 'gemini-flash-latest';

const args = process.argv.slice(2);
const getOpt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const KEEP = Number(getOpt('--limit') || 0) || 8;   // 各ジャンルで残す★5の上限
const HITS = 20;                                     // 1検索あたりの取得件数

// --finalize モード: レビュー済みJSONから recommendations.json を出力して終了
const finalizeFrom = getOpt('--finalize');
if (finalizeFrom) {
  const approved = JSON.parse(fs.readFileSync(finalizeFrom, 'utf8')); // {ham:[...],roe:[...],...}
  const byCategory = {};
  for (const key of Object.keys(CATEGORY_DEFS)) byCategory[key] = { products: approved[key] || [] };
  const today = new Date().toISOString().slice(0, 10);
  const json = assembleRecoJson(today, byCategory);
  fs.writeFileSync('recommendations.json', JSON.stringify(json, null, 2) + '\n');
  fs.writeFileSync('dist-web/recommendations.json', JSON.stringify(json, null, 2) + '\n');
  console.log('recommendations.json（直下＋dist-web）を書き出しました（越さん監修確定分）');
  process.exit(0);
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// --- 楽天 商品検索（説明文 itemCaption 付き） ---
async function rakutenSearch(keyword, hits) {
  const appId = process.env.RAKUTEN_APP_ID;
  const accessKey = process.env.RAKUTEN_ACCESS_KEY;
  if (!appId || !accessKey) throw new Error('RAKUTEN_APP_ID / RAKUTEN_ACCESS_KEY 未設定');
  const url = `https://openapi.rakuten.co.jp/ichibams/api/IchibaItem/Search/20260401`
    + `?applicationId=${encodeURIComponent(appId)}&accessKey=${encodeURIComponent(accessKey)}`
    + `&keyword=${encodeURIComponent(keyword)}&hits=${hits}&availability=1`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('楽天検索失敗 ' + res.status);
  const j = await res.json();
  return (j.Items || []).map(w => {
    const it = w.Item || w;
    return {
      name: it.itemName || '',
      shop: it.shopName || '',
      price: it.itemPrice ?? null,
      url: (it.itemUrl || '').split('?')[0], // ?rafcid=... 等の追跡パラメータを除去（クリーンな普通リンク）
      caption: it.itemCaption || '',
    };
  }).filter(x => x.name && x.url);
}

// --- Gemini: 商品説明文から原材料を見つけて添加物判定（原材料が無ければ found:false） ---
const GEMINI_PROMPT = `次は楽天市場の商品説明文です。この中に「原材料名」（または「原材料」「名称・原材料」）の記載があれば、そこに書かれた添加物だけを抽出し、各添加物に注目度(高/中/低)を付けてください。
重要: 原材料の記載が見当たらない場合は、推測で補完せず found を false にしてください。記載がある場合のみ found を true にします。
食品そのものの材料（豚肉・砂糖・小麦粉・卵・米など）は添加物に含めない。
判定基準: 高=発がん性・毒性・行動への影響・海外規制例がある（例: 亜硝酸Na、タール色素=赤色○号青色○号、安息香酸、ソルビン酸、BHA/BHT、臭素酸カリウム、サッカリン、合成甘味料、合成香料）。中=摂りすぎ注意（例: リン酸塩、カラメル色素、乳化剤、pH調整剤、加工でん粉、増粘多糖類の一部）。低=自然由来・一般的（例: 調味料(アミノ酸等)、クエン酸、ビタミンC、にがり、ペクチン）。迷ったら高い方へ。
JSONのみ出力:
{"found": true/false, "additives":[{"name":"...","level":"高|中|低"}]}
商品説明文: `;

async function classifyFromCaption(caption) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY 未設定');
  const body = {
    contents: [{ parts: [{ text: GEMINI_PROMPT + caption.slice(0, 6000) }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'object',
        properties: {
          found: { type: 'boolean' },
          additives: {
            type: 'array',
            items: {
              type: 'object',
              properties: { name: { type: 'string' }, level: { type: 'string', enum: ['高', '中', '低'] } },
              required: ['name', 'level'],
            },
          },
        },
        required: ['found', 'additives'],
      },
    },
  };
  let res;
  for (const model of [GEMINI_MODEL, GEMINI_FALLBACK_MODEL]) {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${key}`;
    res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
    if (res.status !== 404) break;   // 404 = モデル廃止 → フォールバックで再試行
  }
  if (!res.ok) throw new Error('Gemini failed ' + res.status);
  const j = await res.json();
  const text = j.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) { console.warn('  Gemini応答が空'); return { found: false, additives: [] }; }
  const o = JSON.parse(text);
  return { found: !!o.found, additives: o.additives || [] };
}

// --- メイン ---
const byCategoryForReview = {};
for (const { key, queries } of categoryQueries()) {
  console.log(`\n=== ${CATEGORY_DEFS[key].label} ===`);
  const products = [];
  const seen = new Set();
  for (const q of queries) {
    if (products.length >= KEEP) break;
    let items;
    try { items = await rakutenSearch(q, HITS); }
    catch (e) { console.warn(`  楽天検索失敗(${q}):`, e.message); continue; }
    await sleep(1200); // 楽天レート配慮（1秒1回）
    for (const it of items) {
      if (products.length >= KEEP) break;
      if (seen.has(it.url)) continue;
      seen.add(it.url);
      if (it.name.includes('ふるさと納税')) continue; // 寄付・価格が誤解を招くため不採用
      if (!it.caption) continue;            // 説明文なし→原材料も無いので飛ばす
      let cls;
      try { cls = await classifyFromCaption(it.caption); }
      catch (e) { console.warn('  Gemini失敗:', it.name.slice(0, 20), e.message); continue; }
      if (!cls.found) continue;             // 原材料が確認できない→安全のため不採用
      const scores = SE.computeScores(cls.additives);
      if (!isStarFive(scores)) continue;    // 大人&子ども両方★5のみ
      products.push({
        name: it.name, maker: it.shop, adult: 5, child: 5,
        price: it.price, url: it.url,
        _additives: cls.additives.map(a => `${a.name}(${a.level})`).join(', ') || '添加物なし',
      });
      console.log(`  ★5: ${it.name.slice(0, 36)} ¥${it.price}`);
      await sleep(800);                     // Gemini/全体ペース配慮
    }
  }
  byCategoryForReview[key] = products;
  console.log(`  → ${products.length}件`);
  // ジャンルごとに途中保存（終盤で停止してもデータを失わない）
  fs.writeFileSync('approved_candidates.json', JSON.stringify(byCategoryForReview, null, 2));
}

fs.writeFileSync('approved_candidates.json', JSON.stringify(byCategoryForReview, null, 2));
console.log('\napproved_candidates.json を書き出しました。越さんが確認・不要行を削除後、');
console.log('node scripts/build_recommendations.mjs --finalize approved_candidates.json で recommendations.json を確定します。');

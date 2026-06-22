/* ★5代替商品DBビルダー（手元で実行・本番には乗らない）
 * 使い方:
 *   node scripts/build_recommendations.mjs            # 全ジャンル
 *   node scripts/build_recommendations.mjs --limit 5  # 各ジャンル5件まで（動作確認）
 *   node scripts/build_recommendations.mjs --dry-run  # 楽天照合をスキップ（url無し＝最終的に除外される）
 * 必要:
 *   .env に GEMINI_API_KEY（必須）、RAKUTEN_APP_ID＋RAKUTEN_ACCESS_KEY（楽天照合する場合）
 *   ※ 楽天は「API/バックエンドサービス」型で登録し、許可IPに実行マシンのグローバルIPv4を登録すること。
 * 出力:
 *   approved_candidates.json … 越さんレビュー用の全候補（★5のみ）
 *   ↑から不要行を削って確定したら、--finalize で recommendations.json を書き出す:
 *   node scripts/build_recommendations.mjs --finalize approved_candidates.json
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

const args = process.argv.slice(2);
const getFlag = (name) => args.includes(name);
const getOpt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const LIMIT = Number(getOpt('--limit') || 0) || Infinity;
const DRY = getFlag('--dry-run');

// --finalize モード: レビュー済みJSONから recommendations.json を出力して終了
const finalizeFrom = getOpt('--finalize');
if (finalizeFrom) {
  const approved = JSON.parse(fs.readFileSync(finalizeFrom, 'utf8')); // {ham:[...],roe:[...],...}
  const byCategory = {};
  for (const key of Object.keys(CATEGORY_DEFS)) byCategory[key] = { products: approved[key] || [] };
  // 当日日付を引数で渡せない環境向けに固定したくないので、--finalize 時のみ new Date を使う（ビルド成果物のため再現性は不要）
  const today = new Date().toISOString().slice(0, 10);
  const json = assembleRecoJson(today, byCategory);
  fs.writeFileSync('recommendations.json', JSON.stringify(json, null, 2) + '\n');
  fs.writeFileSync('dist-web/recommendations.json', JSON.stringify(json, null, 2) + '\n');
  console.log('recommendations.json（直下＋dist-web）を書き出しました（越さん監修確定分）');
  process.exit(0);
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// --- Open Food Facts 検索 ---
async function offSearch(query, limit) {
  const pageSize = Math.min(limit === Infinity ? 50 : limit * 3, 100);
  const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(query)}`
    + `&search_simple=1&action=process&json=1&page_size=${pageSize}`
    + `&fields=product_name,product_name_ja,brands,ingredients_text_ja,ingredients_text,code`;
  const res = await fetch(url, { headers: { 'User-Agent': 'TruthReader/1.0 (q7koshi1010@gmail.com)' }, signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('OFF search failed ' + res.status);
  const j = await res.json();
  return (j.products || [])
    .map(p => ({
      name: p.product_name_ja || p.product_name || '',
      maker: (p.brands || '').split(',')[0].trim(),
      ingredients: p.ingredients_text_ja || p.ingredients_text || '',
      code: p.code || '',
    }))
    .filter(p => p.name && p.ingredients);
}

// --- Gemini で添加物を {name,level} に分解（_worker.js の PROMPT と同期させること） ---
const GEMINI_PROMPT = `次の食品の「原材料名」テキストから、添加物だけを抽出し、各添加物に注目度(高/中/低)を付けてJSONで返して。
判定基準: 高=発がん性・毒性・行動への影響・海外規制例がある（例: 亜硝酸Na、タール色素=赤色○号青色○号、安息香酸、ソルビン酸、BHA/BHT、臭素酸カリウム、サッカリン、合成甘味料、合成香料）。中=摂りすぎ注意（例: リン酸塩、カラメル色素、乳化剤、pH調整剤、加工でん粉、増粘多糖類の一部）。低=自然由来・一般的（例: 調味料(アミノ酸等)、クエン酸、ビタミンC、にがり、ペクチン）。迷ったら高い方へ。
食品そのものの材料（豚肉・砂糖・小麦粉など）は含めない。JSONのみ出力:
{"additives":[{"name":"...","level":"高|中|低"}]}
原材料名: `;

async function classifyAdditives(ingredients) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error('GEMINI_API_KEY 未設定');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${key}`;
  const body = {
    contents: [{ parts: [{ text: GEMINI_PROMPT + ingredients }] }],
    generationConfig: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: 'object',
        properties: {
          additives: {
            type: 'array',
            items: {
              type: 'object',
              properties: { name: { type: 'string' }, level: { type: 'string', enum: ['高', '中', '低'] } },
              required: ['name', 'level'],
            },
          },
        },
        required: ['additives'],
      },
    },
  };
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(30000) });
  if (!res.ok) throw new Error('Gemini failed ' + res.status);
  const j = await res.json();
  const text = j.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) { console.warn('  Gemini応答が空（添加物なし扱い）'); return []; }
  return (JSON.parse(text).additives) || [];
}

// --- 楽天 商品検索API で販売ページ照合 ---
async function rakutenLookup(name) {
  const appId = process.env.RAKUTEN_APP_ID;
  const accessKey = process.env.RAKUTEN_ACCESS_KEY;
  if (!appId || !accessKey || DRY) return null; // 鍵未設定/ドライランは url 無し
  // 新方式エンドポイント（applicationId=UUID＋accessKey が必須）
  const url = `https://openapi.rakuten.co.jp/ichibams/api/IchibaItem/Search/20260401`
    + `?applicationId=${encodeURIComponent(appId)}&accessKey=${encodeURIComponent(accessKey)}`
    + `&keyword=${encodeURIComponent(name)}&hits=1&availability=1&sort=%2BitemPrice`;
  const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!res.ok) { console.warn('  楽天API失敗:', res.status); return null; }
  const j = await res.json();
  const item = j.Items?.[0]?.Item || j.Items?.[0] || null; // 旧/新どちらの応答形でも拾う
  if (!item) return null;
  return { url: item.itemUrl, price: item.itemPrice, rakutenName: item.itemName };
}

// --- メイン ---
const byCategoryForReview = {};
for (const { key, query } of categoryQueries()) {
  console.log(`\n=== ${CATEGORY_DEFS[key].label} (${query}) ===`);
  const products = [];
  let candidates;
  try { candidates = await offSearch(query, LIMIT); }
  catch (e) { console.warn('  OFF検索失敗:', e.message); byCategoryForReview[key] = []; continue; }

  let count = 0;
  for (const c of candidates) {
    if (count >= LIMIT) break;
    count++;
    let additives;
    try { additives = await classifyAdditives(c.ingredients); }
    catch (e) { console.warn('  Gemini失敗:', c.name, e.message); continue; }
    const scores = SE.computeScores(additives);
    if (!isStarFive(scores)) continue;             // 大人&子ども両方★5のみ
    const rk = await rakutenLookup(c.name);
    products.push({
      name: c.name, maker: c.maker, adult: 5, child: 5,
      price: rk?.price ?? null, url: rk?.url ?? null,
      _ingredients: c.ingredients,                  // レビュー用（最終JSONには出さない）
    });
    console.log(`  ★5: ${c.name}${rk ? ' [楽天OK]' : ' [楽天なし]'}`);
    await sleep(1100);                              // OFF/楽天/Geminiのレート配慮
  }
  byCategoryForReview[key] = products;
}

// レビュー用に全★5候補を書き出し（越さんが不要行を削る）
fs.writeFileSync('approved_candidates.json', JSON.stringify(byCategoryForReview, null, 2));
console.log('\napproved_candidates.json を書き出しました。越さんが確認・不要行を削除後、');
console.log('node scripts/build_recommendations.mjs --finalize approved_candidates.json で recommendations.json を確定します。');

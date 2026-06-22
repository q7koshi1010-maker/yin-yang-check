# ★5代替商品レコメンド機能 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** スキャン商品の点数が低いとき、同ジャンルの「大人＆子ども両方★5」の実在商品を、楽天の販売ページリンク付きで提案する。

**Architecture:** 採点ロジックを `score-engine.js` に共通化し、アプリ（ブラウザ）と収集スクリプト（Node）が同じ採点を使う。★5商品データは手元の収集スクリプトで作って `recommendations.json` に静的同梱し、本番アプリはそれを読むだけ（本番でライブAPI/スクレイピングはしない）。

**Tech Stack:** 素のHTML+JS（ビルドなし）、Node.js（収集スクリプト・ESM/.mjs）、Cloudflare Pages（_worker.js＝Gemini）、Open Food Facts API、楽天 商品検索API。テストは Node の `node:assert` とブラウザの preview_eval。

## Global Constraints

- 編集対象は `truth-reader-web.html`（ソース）。本番ビルドは `dist-web/index.html`。**両者は常に同一**（編集後に `cp truth-reader-web.html dist-web/index.html`）。
- ★5の定義 = **大人★5 かつ 子ども★5**（`adult===5 && child===5`）。
- 代替商品は**楽天で販売中のものに限る**。`url`（楽天販売ページ）が無い商品は載せない。
- リンクは**アフィリエイトではない普通のリンク**。`target="_blank" rel="noopener noreferrer"`。
- 採点ロジックの唯一の正＝`dist-web/score-engine.js`。アプリ側で採点関数を直書きしない。
- APIキーはコードに直書きせず `.env`（`GEMINI_API_KEY` / `RAKUTEN_APP_ID`）から読む。
- 本番デプロイは越さんの承認後のみ（このプランでは行わない）。
- 日本語UI。専門用語には括弧で言い換えを添える既存方針を踏襲。

---

## File Structure

- `dist-web/score-engine.js` — **新規**。採点コア（減点表・ptsToStar・FORCE_ONE・forceOneHits・hasForceOne・computeScores）。`globalThis.ScoreEngine` に公開。UI文言は持たない。
- `truth-reader-web.html` — **改修**。インラインの採点関数を削除し `score-engine.js` を読み込む。ジャンル判定 `matchRecoCategory`、`RECO_DB` 読み込み、recoBox 拡張を追加。
- `dist-web/index.html` — `truth-reader-web.html` のコピー（同期）。
- `dist-web/recommendations.json` — **新規**。ジャンル別★5データ（楽天URL付き）。
- `scripts/test_score_engine.mjs` — **新規**。採点コアの同一性テスト（Node）。
- `scripts/build_recommendations.mjs` — **新規**。収集→Gemini判定→採点→★5抽出→楽天照合→JSON出力。
- `scripts/build_helpers.mjs` — **新規**。build の純粋関数（★5フィルタ・検索クエリ生成・JSON組み立て）。テスト対象。
- `scripts/test_build_helpers.mjs` — **新規**。build_helpers のテスト（Node）。

---

## Task 1: 採点コアを score-engine.js に切り出し＋Node同一性テスト

**Files:**
- Create: `dist-web/score-engine.js`
- Create: `scripts/test_score_engine.mjs`

**Interfaces:**
- Produces: `globalThis.ScoreEngine = { DEDUCT_ADULT, DEDUCT_CHILD, ptsToStar, FORCE_ONE, forceOneHits, hasForceOne, computeScores }`
  - `computeScores(additives: {name,level}[]) -> {adult:number, child:number}`
  - `forceOneHits(additives) -> {name:string, why:string}[]`

- [ ] **Step 1: score-engine.js を作成**

`dist-web/score-engine.js`:
```js
/* Truth Reader 採点エンジン（共通コア）
 * アプリ(truth-reader-web.html)と収集スクリプト(scripts/build_recommendations.mjs)が
 * この1ファイルを共有して採点する。UI文言は含めない（純粋な採点計算のみ）。
 */
(function (root) {
  // 減点表（大人 / 子ども）
  var DEDUCT_ADULT = { '高': 20, '中': 10, '低': 2 };
  var DEDUCT_CHILD = { '高': 30, '中': 16, '低': 3 };

  function ptsToStar(pts) {
    pts = Math.max(0, pts);
    if (pts >= 88) return 5;
    if (pts >= 68) return 4;
    if (pts >= 48) return 3;
    if (pts >= 25) return 2;
    return 1;
  }

  // 一発★1（key=名前部分一致 / why=理由）。具体的なkeyほど先に置く。
  var FORCE_ONE = [
    { key: '亜硝酸', why: '発色剤。お肉のアミンとくっついて発がん性物質に変わる、って指摘されているんだ' },
    { key: 'OPP', why: '輸入かんきつの防カビ剤。動物実験で膀胱・腎臓のがんが高い割合で出た、という公的機関の結果があるよ' },
    { key: 'BHA', why: '酸化防止剤（油の酸化を防ぐ薬）。動物実験で胃にがんが出て「酸化防止剤で最も危険」とも言われているんだ' },
    { key: 'TBZ', why: '輸入かんきつの防カビ剤。妊婦さんやお腹の赤ちゃんへの催奇形性（生まれつきの異常を起こすこと）が心配されているよ' },
    { key: 'チアベンダゾール', why: '防カビ剤TBZのこと。妊婦さん・胎児への催奇形性（生まれつきの異常）が心配されているよ' },
    { key: '赤色2号', why: '合成着色料。アメリカでは使用禁止になっているんだ（発がんの証拠自体は確定的ではないけれど、念のため厳しく見ているよ）' },
    { key: '赤2', why: '合成着色料の赤色2号。アメリカでは使用禁止になっているよ' },
    { key: 'カラメル', why: 'カラメル色素のうちⅢ・Ⅳタイプに発がん性の指摘があるんだ。表示では種類を見分けられないから、安全のため厳しめに見ているよ' }
  ];

  function forceOneHits(additives) {
    var hits = [];
    (additives || []).forEach(function (x) {
      var nm = (x && x.name) || '';
      var f = FORCE_ONE.find(function (f) { return nm.includes(f.key); });
      if (f) hits.push({ name: nm, why: f.why });
    });
    return hits;
  }

  function hasForceOne(additives) { return forceOneHits(additives).length > 0; }

  function computeScores(additives) {
    if (hasForceOne(additives)) return { adult: 1, child: 1 };
    var a = 100, c = 100;
    (additives || []).forEach(function (x) {
      a -= (DEDUCT_ADULT[x.level] || 0);
      c -= (DEDUCT_CHILD[x.level] || 0);
    });
    return { adult: ptsToStar(a), child: ptsToStar(c) };
  }

  root.ScoreEngine = {
    DEDUCT_ADULT: DEDUCT_ADULT,
    DEDUCT_CHILD: DEDUCT_CHILD,
    ptsToStar: ptsToStar,
    FORCE_ONE: FORCE_ONE,
    forceOneHits: forceOneHits,
    hasForceOne: hasForceOne,
    computeScores: computeScores
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
```

- [ ] **Step 2: 同一性テストを作成（先に失敗させる）**

`scripts/test_score_engine.mjs`:
```js
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import path from 'node:path';

// score-engine.js を副作用ロード（globalThis.ScoreEngine を設定）
await import(pathToFileURL(path.resolve('dist-web/score-engine.js')).href);
const SE = globalThis.ScoreEngine;
assert.ok(SE, 'ScoreEngine が globalThis に無い');

const cs = SE.computeScores;

// 1) FORCE_ONE 6系統は全て★1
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

console.log('score-engine: ALL PASS');
```

- [ ] **Step 3: テストを実行して通ることを確認**

Run: `node scripts/test_score_engine.mjs`
Expected: `score-engine: ALL PASS`（最初に Step 1 のファイルを作っているので通る。もし `ScoreEngine が無い` 等で失敗したら score-engine.js の globalThis 代入を見直す）

- [ ] **Step 4: コミット**

```bash
git add dist-web/score-engine.js scripts/test_score_engine.mjs
git commit -m "feat(truth-reader): 採点コアを score-engine.js に共通化＋同一性テスト"
```

---

## Task 2: アプリを score-engine.js 利用に切り替え（挙動は不変）

**Files:**
- Modify: `truth-reader-web.html`（インライン採点を削除し `<script src>` 化）
- Sync: `dist-web/index.html`

**Interfaces:**
- Consumes: `window.ScoreEngine.computeScores`, `window.ScoreEngine.forceOneHits`（Task 1）

- [ ] **Step 1: score-engine.js を読み込む script タグを追加**

`truth-reader-web.html` の、アプリ本体のインライン `<script>`（`/* ====== 5段階スコア定義 ====== */` を含むもの）の**直前**に、外部スクリプト読み込みを1行追加する。`<head>` でなくアプリ script の直前で良い（同期スクリプトなので先に実行される）。

挿入する行（既存のアプリ用 `<script>` 開始タグの直前）:
```html
<script src="score-engine.js"></script>
```

- [ ] **Step 2: インラインの採点定義を削除し、ScoreEngine から取り込む**

`truth-reader-web.html` の以下のブロック（採点ルール〜computeScores）を探す：
```js
/* ====== 採点ルール（ルーブリック・辛口版／大人と子どもで別） ====== */
const DEDUCT_ADULT = {高:20, 中:10, 低:2};   // 大人
const DEDUCT_CHILD = {高:30, 中:16, 低:3};   // 子ども（より厳しく）
function ptsToStar(pts){
  ...
}
// 含まれていたら問答無用で★1にする添加物（key=名前に含まれる文字で判定 / why=★1の理由）
// ...
const FORCE_ONE = [
  ...
];
// マッチした添加物ごとに {name, why} を返す（1添加物につき最初に一致したルール）
function forceOneHits(additives){
  ...
}
function hasForceOne(additives){ return forceOneHits(additives).length > 0; }

// 原材料表示に出ない“かくれ添加物”...（←ここから下のHIDDEN_NOTES等は残す）
```
このうち **`DEDUCT_ADULT` 〜 `hasForceOne` の定義と、その直後の `computeScores` 関数定義まで** を削除する。`HIDDEN_NOTES` / `hiddenNotes()` は**残す**。`computeScores` も score-engine 側にあるので削除する。

削除した位置に、ScoreEngine からの取り込みを置く：
```js
/* ====== 採点エンジン（score-engine.js から取り込み） ====== */
const { computeScores, forceOneHits } = window.ScoreEngine;
```

注意：
- `LVL_COL`, `SCORE_DEF`, `ptsToStar` を**HTML側で直接参照している箇所が無いか**確認する。`ptsToStar` はHTML内で直接呼ばれていない（computeScores 経由のみ）なら取り込み不要。もしHTML内で `ptsToStar(` を直接呼ぶ箇所があれば、取り込みに `ptsToStar` も加える：`const { computeScores, forceOneHits, ptsToStar } = window.ScoreEngine;`
- `FORCE_ONE` をHTML内で直接参照していないか確認（render は `forceOneHits` 経由）。参照があれば取り込みに加える。

- [ ] **Step 3: ブラウザで挙動が変わっていないことを確認**

```bash
# プレビューサーバが起動していなければ:
# preview_start("truth-reader-web") 相当
```
preview_eval で `http://localhost:8788/truth-reader-web.html` を開き、次を評価：
```js
(function(){
  const cs = window.ScoreEngine.computeScores;
  return {
    nitrite: cs([{name:'亜硝酸Na',level:'高'}]),               // {adult:1,child:1}
    opp:     cs([{name:'防カビ剤(OPP)',level:'高'}]),          // {adult:1,child:1}
    normal:  cs([{name:'リン酸塩',level:'中'},{name:'調味料(アミノ酸等)',level:'低'}]), // {adult:5,child:4}
    safe:    cs([{name:'ビタミンC',level:'低'}]),               // {adult:5,child:5}
    consoleErrors: 'check preview_console_logs(level=error) is empty'
  };
})();
```
Expected: 上記コメントの値どおり。`preview_console_logs(level:error)` が空であること。

- [ ] **Step 4: dist-web に同期**

```bash
cp truth-reader-web.html dist-web/index.html
diff -q truth-reader-web.html dist-web/index.html && echo SYNCED
```
Expected: `SYNCED`

- [ ] **Step 5: Node 同一性テストを再実行（回帰確認）**

Run: `node scripts/test_score_engine.mjs`
Expected: `score-engine: ALL PASS`

- [ ] **Step 6: コミット**

```bash
git add truth-reader-web.html dist-web/index.html
git commit -m "refactor(truth-reader): アプリの採点を score-engine.js 利用に切替（挙動不変）"
```

---

## Task 3: ジャンル判定 matchRecoCategory を追加

**Files:**
- Modify: `truth-reader-web.html`（`hiddenNotes()` の直後に追加）
- Sync: `dist-web/index.html`

**Interfaces:**
- Produces: `matchRecoCategory(data: {name?,cat?}) -> 'ham'|'roe'|'bread'|'dressing'|null`、`RECO_CATEGORIES`（ラベル/キーワード定義）

- [ ] **Step 1: RECO_CATEGORIES と matchRecoCategory を追加**

`truth-reader-web.html` 内、`hiddenNotes(data)` 関数定義の直後に追加：
```js
/* ====== 代替商品レコメンドのジャンル判定 ====== */
const RECO_CATEGORIES = {
  ham:      { label:'ハム・ベーコン・ウインナー', keywords:['ハム','ベーコン','ウインナー','ソーセージ'] },
  roe:      { label:'明太子・たらこ・魚卵',       keywords:['明太子','たらこ','数の子','いくら','魚卵','すじこ'] },
  bread:    { label:'食パン・パン類',             keywords:['食パン','菓子パン','ロールパン','コッペパン','パン'] },
  dressing: { label:'ドレッシング・調味料',       keywords:['ドレッシング','ぽん酢','ポン酢','たれ','タレ','つゆ','めんつゆ'] },
};
// 商品名＋カテゴリにキーワードが含まれる最初のジャンルキーを返す（無ければ null）
function matchRecoCategory(data){
  const hay = `${(data&&data.name)||''} ${(data&&data.cat)||''}`;
  for(const key in RECO_CATEGORIES){
    if(RECO_CATEGORIES[key].keywords.some(k => hay.includes(k))) return key;
  }
  return null;
}
```

- [ ] **Step 2: ブラウザで判定をテスト**

preview_eval（リロード後）で評価：
```js
(function(){
  const t = (n,c)=>matchRecoCategory({name:n,cat:c});
  return {
    ham:     t('ロースハム','食肉加工品 / 冷蔵'),     // 'ham'
    roe:     t('辛子明太子','水産加工品'),            // 'roe'
    bread:   t('超熟 食パン','パン類 / 常温'),        // 'bread'
    dressing:t('和風ドレッシング','調味料'),          // 'dressing'
    none:    t('ポテトチップス','スナック菓子'),       // null
  };
})();
```
Expected: コメントどおり（最後は `null`）。

- [ ] **Step 3: dist-web 同期＋コミット**

```bash
cp truth-reader-web.html dist-web/index.html && diff -q truth-reader-web.html dist-web/index.html && echo SYNCED
git add truth-reader-web.html dist-web/index.html
git commit -m "feat(truth-reader): 代替商品ジャンル判定 matchRecoCategory を追加"
```
Expected: `SYNCED`

---

## Task 4: recommendations.json 読み込み＋recoBox に★5商品＋楽天リンクを表示

**Files:**
- Create: `dist-web/recommendations.json`（初回はシード。products は実データ投入前なのでサンプル1件＋空配列）
- Modify: `truth-reader-web.html`（CSS追加・RECO_DB読み込み・recoBox描画拡張）
- Sync: `dist-web/index.html`

**Interfaces:**
- Consumes: `matchRecoCategory`（Task 3）, `data.score`/`data.scoreChild`（既存 renderResult が設定）
- Produces: グローバル `RECO_DB`（読み込んだJSON or null）, `renderRecoProducts(categoryKey)`

- [ ] **Step 1: recommendations.json を作成（描画テスト用シードを含む）**

`dist-web/recommendations.json`:
```json
{
  "updated": "2026-06-21",
  "source": "Open Food Facts + メーカー公式（越さん監修）／リンク=楽天 商品検索API",
  "categories": {
    "ham": {
      "label": "ハム・ベーコン・ウインナー",
      "products": [
        { "name": "無塩せきロースハム（テスト）", "maker": "サンプル食品", "adult": 5, "child": 5, "price": 498, "url": "https://item.rakuten.co.jp/example/sample-ham/" }
      ]
    },
    "roe":      { "label": "明太子・たらこ・魚卵", "products": [] },
    "bread":    { "label": "食パン・パン類", "products": [] },
    "dressing": { "label": "ドレッシング・調味料", "products": [] }
  }
}
```
※ ham の1件は描画テスト用のダミー。実データ投入（Task 6）で差し替える。

- [ ] **Step 2: ★5商品カードのCSSを追加**

`truth-reader-web.html` の `.hint-foot{...}` ルールの直後に追加：
```css
  /* ★5代替商品（楽天リンク付き） */
  .reco-prod{margin-top:10px;border:1px solid var(--line);border-radius:12px;padding:12px 14px;background:var(--white)}
  .reco-prod .rp-name{font-weight:700;font-size:14px;color:var(--text)}
  .reco-prod .rp-meta{margin-top:3px;font-size:12px;color:var(--sub)}
  .reco-prod .rp-star{color:var(--s4);font-weight:800;margin-left:6px}
  .reco-prod .rp-link{display:inline-block;margin-top:8px;font-size:13px;font-weight:700;color:var(--accent-d);text-decoration:none;border:1.5px solid var(--accent-d);border-radius:999px;padding:6px 14px}
  .reco-prod .rp-note{margin-top:8px;font-size:11px;color:var(--sub)}
```

- [ ] **Step 3: アプリ起動時に recommendations.json を読み込む**

`truth-reader-web.html` のアプリ用 `<script>` 内、`const { computeScores, forceOneHits } = window.ScoreEngine;` の直後に追加：
```js
/* ====== ★5代替商品DB（起動時に読み込み・失敗してもアプリは継続） ====== */
let RECO_DB = null;
fetch('recommendations.json')
  .then(r => r.ok ? r.json() : Promise.reject(r.status))
  .then(j => { RECO_DB = j; })
  .catch(e => { console.warn('recommendations.json 読み込み失敗（タイプ名表示にフォールバック）', e); });
```

- [ ] **Step 4: recoBox 描画に★5商品リストを追加**

`truth-reader-web.html` の renderResult 内、既存の代替品レコメンド部分を探す：
```js
  // まとめ代替品レコメンド（商品まるごと単位）
  const recoBox = document.getElementById('recoBox');
  const r = data.recommend;
  if(r && r.altType && Math.min(data.score, data.scoreChild) <= 3){
    recoBox.innerHTML = `
      <div class="reco">
        <div class="reco-h">🔄 この商品を避けたい方へ</div>
        <div class="reco-lead">「<b>${esc(data.name)}</b>」なら、添加物の少ない<b>${esc(r.altType)}</b>がおすすめ</div>
        ${r.reason ? `<div class="reco-reason">${esc(r.reason)}</div>` : ''}
        <div class="reco-note">🔜 具体的な商品（価格・購入先）の提案は近日公開予定です</div>
      </div>`;
  } else {
    recoBox.innerHTML = '';
  }
```
これを次に置き換える（★5実商品があればカードを出し、無ければ従来の「近日公開」文に自動フォールバック）：
```js
  // まとめ代替品レコメンド（商品まるごと単位 ＋ ★5実商品）
  const recoBox = document.getElementById('recoBox');
  const r = data.recommend;
  if(r && r.altType && Math.min(data.score, data.scoreChild) <= 3){
    const catKey = matchRecoCategory(data);
    const prods = (RECO_DB && RECO_DB.categories && RECO_DB.categories[catKey]
                   && RECO_DB.categories[catKey].products || [])
                   .filter(p => p.adult === 5 && p.child === 5 && p.url)
                   .slice(0, 5);
    const prodHtml = prods.map(p => `
      <div class="reco-prod">
        <div class="rp-name">${esc(p.name)}<span class="rp-star">★5</span></div>
        <div class="rp-meta">${esc(p.maker || '')}${p.price ? ' ／ 楽天 約' + Number(p.price).toLocaleString() + '円' : ''}</div>
        <a class="rp-link" href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">楽天で見る →</a>
      </div>`).join('');
    const tail = prods.length
      ? `<div class="reco-prod-head">同じ${esc(RECO_CATEGORIES[catKey].label)}なら、この★5がおすすめ</div>
         ${prodHtml}
         <div class="rp-note">※ リンクを押すと楽天の商品ページが開きます（外部サイト）。</div>`
      : `<div class="reco-note">🔜 具体的な商品（価格・購入先）の提案は近日公開予定です</div>`;
    recoBox.innerHTML = `
      <div class="reco">
        <div class="reco-h">🔄 この商品を避けたい方へ</div>
        <div class="reco-lead">「<b>${esc(data.name)}</b>」なら、添加物の少ない<b>${esc(r.altType)}</b>がおすすめ</div>
        ${r.reason ? `<div class="reco-reason">${esc(r.reason)}</div>` : ''}
        ${tail}
      </div>`;
  } else {
    recoBox.innerHTML = '';
  }
```

- [ ] **Step 5: ブラウザで★5カード表示とフォールバックを確認**

preview_eval（リロード後）。まず RECO_DB が読めるまで一瞬待つため、評価内で関数化：
```js
(async function(){
  // RECO_DB ロード待ち（最大1秒）
  for(let i=0;i<10 && !RECO_DB;i++){ await new Promise(r=>setTimeout(r,100)); }
  // ハム・低スコア → ★5カードが出るはず
  const ham = {
    name:'○○ロースハム', cat:'食肉加工品 / 冷蔵',
    additives:[{name:'亜硝酸Na',cat:'発色剤',level:'高',role:'x',note:'y'}],
    recommend:{altType:'無塩せきロースハム', reason:'発色剤を避けられます'}
  };
  renderResult(ham, null); show('result');
  const hasCard = !!document.querySelector('#recoBox .reco-prod');
  const linkOk = (()=>{ const a=document.querySelector('#recoBox .rp-link'); return a && a.target==='_blank' && a.rel.includes('noopener') && a.href.includes('rakuten'); })();
  return { recoDbLoaded: !!RECO_DB, hasStar5Card: hasCard, rakutenLinkOk: linkOk };
})();
```
Expected: `{ recoDbLoaded:true, hasStar5Card:true, rakutenLinkOk:true }`。
続けてフォールバック確認（魚卵は products 空 → 近日公開文）:
```js
(function(){
  const roe = { name:'辛子明太子', cat:'水産加工品',
    additives:[{name:'亜硝酸Na',cat:'発色剤',level:'高',role:'x',note:'y'}],
    recommend:{altType:'無着色明太子', reason:'発色剤を避けられます'} };
  renderResult(roe, null);
  return { fallbackShown: document.querySelector('#recoBox .reco-note')?.textContent.includes('近日公開') || false,
           noCard: !document.querySelector('#recoBox .reco-prod') };
})();
```
Expected: `{ fallbackShown:true, noCard:true }`。`preview_console_logs(level:error)` が空。

- [ ] **Step 6: スクリーンショットで見た目確認（モバイル）**

preview_resize(mobile) 後 preview_screenshot。ham のカードに「★5」「楽天で見る →」ボタンが出ていること、レイアウト崩れが無いことを目視。

- [ ] **Step 7: dist-web 同期＋コミット**

```bash
cp truth-reader-web.html dist-web/index.html && diff -q truth-reader-web.html dist-web/index.html && echo SYNCED
git add truth-reader-web.html dist-web/index.html dist-web/recommendations.json
git commit -m "feat(truth-reader): ★5代替商品の楽天リンク表示（recoBox拡張＋reco DB読込）"
```
Expected: `SYNCED`

注：`.reco-prod-head` のCSSは任意。未定義でも素のテキストとして表示される。気になる場合は Step 2 のCSSに `.reco-prod-head{margin-top:10px;font-weight:700;font-size:13px;color:var(--text)}` を足す。

---

## Task 5: 収集スクリプト（build_recommendations.mjs）と純粋関数テスト

**Files:**
- Create: `scripts/build_helpers.mjs`
- Create: `scripts/test_build_helpers.mjs`
- Create: `scripts/build_recommendations.mjs`

**Interfaces:**
- Produces（build_helpers）:
  - `isStarFive(scores: {adult,child}) -> boolean`
  - `categoryQueries() -> { key, query }[]`（OFF検索キーワード）
  - `assembleRecoJson(updated: string, byCategory: Record<string,{label,products}>) -> object`
- Consumes: `globalThis.ScoreEngine`（Task 1）

- [ ] **Step 1: build_helpers.mjs を作成（純粋関数）**

`scripts/build_helpers.mjs`:
```js
// 収集スクリプトの純粋関数（外部I/Oを持たない＝テスト可能）

// 4ジャンルのOFF検索キーワード（日本語・カテゴリ寄せ）
export const CATEGORY_DEFS = {
  ham:      { label: 'ハム・ベーコン・ウインナー', query: 'ハム' },
  roe:      { label: '明太子・たらこ・魚卵',       query: '明太子' },
  bread:    { label: '食パン・パン類',             query: '食パン' },
  dressing: { label: 'ドレッシング・調味料',       query: 'ドレッシング' },
};

export function categoryQueries() {
  return Object.entries(CATEGORY_DEFS).map(([key, v]) => ({ key, query: v.query }));
}

export function isStarFive(scores) {
  return !!scores && scores.adult === 5 && scores.child === 5;
}

// byCategory: { ham: { label, products:[{name,maker,adult,child,price,url}] }, ... }
export function assembleRecoJson(updated, byCategory) {
  const categories = {};
  for (const key of Object.keys(CATEGORY_DEFS)) {
    const c = byCategory[key] || {};
    categories[key] = {
      label: CATEGORY_DEFS[key].label,
      // url を持つものだけ（EC販売限定）
      products: (c.products || []).filter(p => p && p.url),
    };
  }
  return {
    updated,
    source: 'Open Food Facts + メーカー公式（越さん監修）／リンク=楽天 商品検索API',
    categories,
  };
}
```

- [ ] **Step 2: build_helpers のテストを作成**

`scripts/test_build_helpers.mjs`:
```js
import assert from 'node:assert/strict';
import { isStarFive, categoryQueries, assembleRecoJson, CATEGORY_DEFS } from './build_helpers.mjs';

// isStarFive
assert.equal(isStarFive({ adult: 5, child: 5 }), true);
assert.equal(isStarFive({ adult: 5, child: 4 }), false);
assert.equal(isStarFive(null), false);

// categoryQueries
const q = categoryQueries();
assert.equal(q.length, 4);
assert.ok(q.every(x => x.key && x.query));

// assembleRecoJson: url 無し商品は除外、4ジャンル必ず存在
const out = assembleRecoJson('2026-06-21', {
  ham: { products: [
    { name: 'A', adult: 5, child: 5, url: 'https://item.rakuten.co.jp/x/a' },
    { name: 'B(url無し)', adult: 5, child: 5 },
  ] },
});
assert.deepEqual(Object.keys(out.categories), ['ham', 'roe', 'bread', 'dressing']);
assert.equal(out.categories.ham.products.length, 1, 'url無しは除外');
assert.equal(out.categories.ham.label, CATEGORY_DEFS.ham.label);
assert.equal(out.categories.roe.products.length, 0);

console.log('build_helpers: ALL PASS');
```

- [ ] **Step 3: テスト実行**

Run: `node scripts/test_build_helpers.mjs`
Expected: `build_helpers: ALL PASS`

- [ ] **Step 4: build_recommendations.mjs を作成（I/Oオーケストレーション）**

`scripts/build_recommendations.mjs`:
```js
/* ★5代替商品DBビルダー（手元で実行・本番には乗らない）
 * 使い方:
 *   node scripts/build_recommendations.mjs            # 全ジャンル
 *   node scripts/build_recommendations.mjs --limit 5  # 各ジャンル5件まで（動作確認）
 *   node scripts/build_recommendations.mjs --dry-run  # 楽天照合をスキップ（url無し＝最終的に除外される）
 * 必要:
 *   .env に GEMINI_API_KEY（必須）、RAKUTEN_APP_ID（楽天照合する場合）
 * 出力:
 *   approved_candidates.json … 越さんレビュー用の全候補（★5のみ）
 *   ↑から不要行を削って確定したら、--finalize で recommendations.json を書き出す:
 *   node scripts/build_recommendations.mjs --finalize approved_candidates.json
 */
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { categoryQueries, isStarFive, assembleRecoJson, CATEGORY_DEFS } from './build_helpers.mjs';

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

// score-engine を副作用ロード
await import(pathToFileURL(path.resolve('dist-web/score-engine.js')).href);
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
  const json = assembleRecoJson(new Date().toISOString().slice(0, 10), byCategory);
  fs.writeFileSync('dist-web/recommendations.json', JSON.stringify(json, null, 2));
  console.log('recommendations.json を書き出しました（越さん監修確定分）');
  process.exit(0);
}

const sleep = (ms) => new Promise(r => setTimeout(r, ms));

// --- Open Food Facts 検索 ---
async function offSearch(query, limit) {
  const url = `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(query)}`
    + `&search_simple=1&action=process&json=1&page_size=${Math.min(limit === Infinity ? 50 : limit * 3, 100)}`
    + `&fields=product_name,product_name_ja,brands,ingredients_text_ja,ingredients_text,code`;
  const res = await fetch(url, { headers: { 'User-Agent': 'TruthReader/1.0 (q7koshi1010@gmail.com)' } });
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
          additives: { type: 'array', items: {
            type: 'object',
            properties: { name: { type: 'string' }, level: { type: 'string', enum: ['高', '中', '低'] } },
            required: ['name', 'level'],
          } },
        },
        required: ['additives'],
      },
    },
  };
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error('Gemini failed ' + res.status);
  const j = await res.json();
  const text = j.candidates?.[0]?.content?.parts?.[0]?.text || '{"additives":[]}';
  return (JSON.parse(text).additives) || [];
}

// --- 楽天 商品検索API で販売ページ照合 ---
async function rakutenLookup(name) {
  const appId = process.env.RAKUTEN_APP_ID;
  if (!appId || DRY) return null; // 未登録/ドライランは url 無し
  const url = `https://app.rakuten.co.jp/services/api/IchibaItem/Search/20220601`
    + `?applicationId=${appId}&keyword=${encodeURIComponent(name)}&hits=1&availability=1&sort=%2BitemPrice`;
  const res = await fetch(url);
  if (!res.ok) return null;
  const j = await res.json();
  const item = j.Items?.[0]?.Item;
  if (!item) return null;
  return { url: item.itemUrl, price: item.itemPrice, rakutenName: item.itemName };
}

// --- メイン ---
const byCategoryForReview = {};
for (const { key, query } of categoryQueries()) {
  console.log(`\n=== ${CATEGORY_DEFS[key].label} (${query}) ===`);
  let products = [];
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
```

- [ ] **Step 5: スクリプトが構文・配線エラー無く起動することを確認（ネットワーク不要の範囲）**

`--finalize` 経路だけは外部APIなしで検証できる。手早く確認：
```bash
printf '{"ham":[{"name":"確認用ハム","maker":"M","adult":5,"child":5,"price":500,"url":"https://item.rakuten.co.jp/x/y"}]}' > /tmp/approved_test.json
node scripts/build_recommendations.mjs --finalize /tmp/approved_test.json
node -e "const j=require('./dist-web/recommendations.json'); if(j.categories.ham.products.length!==1) throw new Error('finalize NG'); console.log('finalize OK')"
```
Expected: `recommendations.json を書き出しました…` → `finalize OK`
※ この検証で `dist-web/recommendations.json` が上書きされるので、直後に Task 4 のシードへ戻す：
```bash
git checkout dist-web/recommendations.json
```
Expected: Task 4 のシード版に復帰。

- [ ] **Step 6: コミット**

```bash
git add scripts/build_helpers.mjs scripts/test_build_helpers.mjs scripts/build_recommendations.mjs
git commit -m "feat(truth-reader): ★5商品 収集スクリプト（OFF→Gemini→採点→楽天照合）と純粋関数テスト"
```

---

## Task 6: 楽天アプリID登録 → 実データ投入（越さんの作業・運用）

**Files:**
- Modify: `.env`（`RAKUTEN_APP_ID` 追加。git 管理外）
- Modify: `dist-web/recommendations.json`（実データ）

これはコードではなく運用タスク。実装者は越さんに次を案内し、伴走する。

- [ ] **Step 1: 楽天ウェブサービス アプリID（無料）を取得**

越さんの作業：
1. 楽天会員でログイン → https://webservice.rakuten.co.jp/ にアクセス
2. 「アプリID発行」→ アプリ名（例: TruthReader）・URL（truth-reader.pages.dev）を入力して新規発行
3. 発行された **applicationId** を控える（収益化しないのでアフィリエイトIDは不要）

- [ ] **Step 2: .env に登録**

`.env` に1行追記（実装者が越さんから受け取って設定。値はコミットしない）：
```
RAKUTEN_APP_ID=（発行されたapplicationId）
```
確認：`.env` が `.gitignore` 済みか確認。未登録なら `.gitignore` に `.env` を追加してコミット。

- [ ] **Step 3: 収集を実行（まず少量）**

```bash
node scripts/build_recommendations.mjs --limit 5
```
Expected: 各ジャンルで `★5: <商品名> [楽天OK/なし]` が表示され、`approved_candidates.json` 生成。

- [ ] **Step 4: 越さんレビュー → 確定**

越さんが `approved_candidates.json` を開き、各ジャンルで「これは本当に勧めたい★5か」を確認、不要行を削除。`url` が無い行（楽天になし）は最終的に自動除外される。確定後：
```bash
node scripts/build_recommendations.mjs --finalize approved_candidates.json
```
Expected: `dist-web/recommendations.json` が実データで更新。

- [ ] **Step 5: ブラウザで実データ表示を確認**

preview で各ジャンルの低スコア商品をスキャン想定（Task 4 Step 5 の評価を実データで再実行）。★5カードが実商品＋実楽天リンクで出ること。

- [ ] **Step 6: 本番反映（越さん承認後）**

```bash
cp truth-reader-web.html dist-web/index.html
npx wrangler pages deploy dist-web --project-name=truth-reader --commit-dirty=true
```
※ デプロイは越さんの「公開して」の承認を得てから実行する。

- [ ] **Step 7: コミット**

```bash
git add dist-web/recommendations.json
git commit -m "data(truth-reader): ★5代替商品 実データ投入（越さん監修・楽天リンク付き）"
```

---

## Self-Review（記入済み）

- **Spec coverage:** 採点共通化(§4)=Task1-2 / ジャンル判定(§6)=Task3 / 表示・楽天リンク(§6,§7)=Task4 / 収集パイプライン(§5)=Task5 / 楽天登録(§10)＋実データ=Task6 / エラー処理(§8)=Task4 Step4のフォールバック分岐とTask4 Step3のcatch / テスト(§9)=各Taskの検証ステップ。全§に対応タスクあり。
- **Placeholder scan:** 「TODO/TBD/後で」等は本文に無し。各コードステップは実コードを記載。
- **Type consistency:** `computeScores -> {adult,child}`、`isStarFive({adult,child})`、`matchRecoCategory -> key|null`、products の形 `{name,maker,adult,child,price,url}` は Task4/5/6 で一致。`RECO_CATEGORIES`（アプリ側ジャンル判定キーワード）と `CATEGORY_DEFS`（スクリプト側OFF検索/ラベル）は役割が別だがラベル文字列は一致。

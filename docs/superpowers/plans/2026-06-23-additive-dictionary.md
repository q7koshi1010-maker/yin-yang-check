# 添加物「高/中/低」判定辞書 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Geminiが抽出した添加物名を越さん監修の辞書で照合し、高/中/低を決定論的に上書きして判定ブレをなくす（コード機構＋seed辞書まで。100〜150個の本投入は別フェーズ）。

**Architecture:** 静的辞書 `additive-levels.json` を `additive-dict.js`（globalThis.AdditiveDict）の `applyAdditiveDict` で適用。アプリは採点・カード表示の前に辞書で level を上書きし、辞書に無い添加物はGeminiのlevelを維持。FORCE_ONE（★1）と採点エンジン（score-engine.js）は不変。

**Tech Stack:** 素のHTML+JS（ビルドなし）、Node.js（テスト・ESM）、Cloudflare Pages。テストは node:assert とブラウザ preview_eval。

## Global Constraints

- 編集対象は `truth-reader-web.html`（ソース）。本番ビルドは `dist-web/index.html`。**両者は常に同一**（編集後 `cp truth-reader-web.html dist-web/index.html`）。
- `additive-dict.js` と `additive-levels.json` は「**直下＝ソース、dist-web＝コピー**」で常に同一（cpで同期）。
- 辞書 `level` は `高` | `中` | `低` のみ。★1は辞書に入れず FORCE_ONE で処理（二重管理回避）。
- 照合は「添加物名に `match` キーが**部分一致**したら採用」。dict.additives の**先頭から最初に一致したエントリ**を採用（具体的・長いキーのエントリを先に置く）。
- 上書きは**非破壊**（元の additives 配列を変更しない）。
- 辞書読込失敗・辞書に無い添加物 → Geminiのlevelのまま（アプリは壊れない）。
- 採点重み（DEDUCT）・★閾値・Gemini抽出・FORCE_ONE は**変更しない**。
- APIキーは扱わない。日本語UI方針を踏襲。
- 本番デプロイは越さんの承認後のみ（このプランでは行わない）。

---

## File Structure

- `additive-dict.js` — **新規**（直下＝ソース）。`globalThis.AdditiveDict = { lookupLevel, applyAdditiveDict }`。純粋なデータ参照ロジックのみ（採点math は score-engine.js のまま）。
- `dist-web/additive-dict.js` — コピー（本番配信用）。
- `additive-levels.json` — **新規**（直下＝ソース）。seed辞書（数件）。本投入は別フェーズ。
- `dist-web/additive-levels.json` — コピー。
- `scripts/test_additive_dict.mjs` — **新規**。照合・上書き・非破壊・score-engine統合・コピー一致のテスト。
- `truth-reader-web.html` / `dist-web/index.html` — **改修**。`<script src="additive-dict.js">` 追加、`ADDITIVE_DICT` 読込、`renderResult` で採点・表示前に辞書適用。

---

## Task 1: 辞書ロジック additive-dict.js ＋ seed辞書 ＋ Nodeテスト

**Files:**
- Create: `additive-dict.js`（＋ `dist-web/additive-dict.js` コピー）
- Create: `additive-levels.json`（＋ `dist-web/additive-levels.json` コピー）
- Create: `scripts/test_additive_dict.mjs`

**Interfaces:**
- Produces: `globalThis.AdditiveDict = { lookupLevel, applyAdditiveDict }`
  - `lookupLevel(name: string, dict: {additives:[...]}) -> '高'|'中'|'低'|null`
  - `applyAdditiveDict(additives: {name,level,...}[], dict) -> 新しい配列（levelを上書き・非破壊）`
- Consumes: `globalThis.ScoreEngine`（既存 score-engine.js、統合テスト用）

- [ ] **Step 1: additive-dict.js を作成**

`additive-dict.js`:
```js
/* Truth Reader 添加物辞書（高/中/低の上書き）
 * Geminiが抽出した添加物名を越さん監修の辞書で照合し、level を決定論的に上書きする。
 * 採点math は score-engine.js（別ファイル）。ここは辞書参照のみ。★1は辞書に入れずFORCE_ONEで処理。
 * dict 形: { additives: [{ name, match:[...], level:'高'|'中'|'低', reason, source }] }
 */
(function (root) {
  // 添加物名に match キーが部分一致する最初のエントリの level を返す（無ければ null）
  function lookupLevel(name, dict) {
    var nm = name || '';
    var list = (dict && dict.additives) || [];
    for (var i = 0; i < list.length; i++) {
      var keys = list[i].match || [];
      for (var j = 0; j < keys.length; j++) {
        if (keys[j] && nm.includes(keys[j])) return list[i].level;
      }
    }
    return null;
  }
  // 各添加物の level を辞書値で上書きした「新しい配列」を返す（元配列は破壊しない）
  function applyAdditiveDict(additives, dict) {
    return (additives || []).map(function (a) {
      var lv = lookupLevel((a && a.name) || '', dict);
      return lv ? Object.assign({}, a, { level: lv }) : a;
    });
  }
  root.AdditiveDict = { lookupLevel: lookupLevel, applyAdditiveDict: applyAdditiveDict };
})(typeof globalThis !== 'undefined' ? globalThis : this);
```

- [ ] **Step 2: seed辞書 additive-levels.json を作成**

`additive-levels.json`:
```json
{
  "updated": "2026-06-23",
  "source": "越さんの加工食品診断士データ（seed・暫定／本投入は別フェーズ）",
  "additives": [
    { "name": "ソルビン酸K", "match": ["ソルビン酸"], "level": "高", "reason": "保存料。動物実験で成長抑制などの報告がある。", "source": "watanabe(seed)" },
    { "name": "安息香酸Na", "match": ["安息香酸"], "level": "高", "reason": "保存料。ビタミンCと反応してベンゼンが生じる指摘。", "source": "watanabe(seed)" },
    { "name": "リン酸塩", "match": ["リン酸塩", "リン酸Na", "リン酸ナトリウム"], "level": "中", "reason": "結着剤。摂りすぎでカルシウムの吸収を妨げる指摘。", "source": "kouza(seed)" },
    { "name": "乳化剤", "match": ["乳化剤"], "level": "中", "reason": "一括名で詳細不明な場合があり、頻繁な摂取は気にしたい。", "source": "kouza(seed)" },
    { "name": "調味料(アミノ酸等)", "match": ["調味料(アミノ酸", "調味料（アミノ酸"], "level": "低", "reason": "うま味調味料。通常量なら安全性評価は確立。", "source": "kouza(seed)" },
    { "name": "ビタミンC", "match": ["ビタミンC", "アスコルビン酸"], "level": "低", "reason": "酸化防止・栄養強化。安全性は高い。", "source": "kouza(seed)" }
  ]
}
```

- [ ] **Step 3: dist-web へコピー**

Run:
```bash
cp additive-dict.js dist-web/additive-dict.js && cp additive-levels.json dist-web/additive-levels.json && echo COPIED
```
Expected: `COPIED`

- [ ] **Step 4: テストを作成**

`scripts/test_additive_dict.mjs`:
```js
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
```

- [ ] **Step 5: テスト実行**

Run: `node scripts/test_additive_dict.mjs`
Expected: `additive-dict: ALL PASS`

- [ ] **Step 6: コミット**

```bash
git add additive-dict.js dist-web/additive-dict.js additive-levels.json dist-web/additive-levels.json scripts/test_additive_dict.mjs
git commit -m "feat(truth-reader): 添加物 高/中/低 辞書ロジック additive-dict.js＋seed辞書＋テスト"
```

---

## Task 2: アプリに辞書を組み込む（採点・表示の前に上書き）

**Files:**
- Modify: `truth-reader-web.html`
- Sync: `dist-web/index.html`

**Interfaces:**
- Consumes: `window.AdditiveDict.applyAdditiveDict`（Task 1）、`ADDITIVE_DICT`（本タスクで追加する読込結果）

- [ ] **Step 1: additive-dict.js を読み込む script タグを追加**

`truth-reader-web.html` の既存行（line 336 付近）:
```html
<script src="score-engine.js"></script>
```
を、次の2行に置き換える（score-engine の直後に追加）:
```html
<script src="score-engine.js"></script>
<script src="additive-dict.js"></script>
```

- [ ] **Step 2: 辞書 additive-levels.json を起動時に読み込む**

`truth-reader-web.html` の `let RECO_DB = null;` で始まる読込ブロック（line 370 付近）を探し、その**直後**に追加:
```js
/* ====== 添加物 高/中/低 辞書（起動時に読み込み・失敗してもGemini判定にフォールバック） ====== */
let ADDITIVE_DICT = null;
fetch('additive-levels.json')
  .then(r => r.ok ? r.json() : Promise.reject(r.status))
  .then(j => { ADDITIVE_DICT = j; })
  .catch(e => { console.warn('additive-levels.json 読み込み失敗（Gemini判定にフォールバック）', e); });
```

- [ ] **Step 3: renderResult で採点前に辞書を適用**

`truth-reader-web.html` の line 453 付近:
```js
  const sc = computeScores(data.additives);
```
を次に置き換える:
```js
  const adds = (ADDITIVE_DICT && window.AdditiveDict)
    ? window.AdditiveDict.applyAdditiveDict(data.additives, ADDITIVE_DICT)
    : data.additives;
  const sc = computeScores(adds);
```

- [ ] **Step 4: FORCE_ONEバナーと添加物カードも上書き後の配列を使う**

同じく `truth-reader-web.html` 内の3箇所を `data.additives` → `adds` に変更（採点と表示を一致させる）:

(1) line 477 付近:
```js
  const hits = forceOneHits(data.additives);
```
→
```js
  const hits = forceOneHits(adds);
```

(2) line 488 付近:
```js
  document.getElementById('addCount').textContent = data.additives.length + '件';
```
→
```js
  document.getElementById('addCount').textContent = adds.length + '件';
```

(3) line 491 付近:
```js
  data.additives.forEach(a=>{
```
→
```js
  adds.forEach(a=>{
```

注: `hiddenNotes(data)`（商品名・カテゴリ判定）と `matchRecoCategory(data)` は data のまま（level に依存しないので変更不要）。

- [ ] **Step 5: ブラウザで上書きと表示一致を確認**

プレビュー起動（preview_start "truth-reader-web"）後、`http://localhost:8788/truth-reader-web.html` で preview_eval:
```js
(async function(){
  for(let i=0;i<20 && !ADDITIVE_DICT;i++){ await new Promise(r=>setTimeout(r,100)); }
  // Geminiが「乳化剤=低」と返した想定 → 辞書で中に上書きされ、子ども★が下がるはず
  const d = { name:'テスト食品', cat:'加工食品',
    additives:[{name:'乳化剤',cat:'乳化剤',level:'低',role:'x',note:'y'}],
    recommend:null };
  renderResult(d, null); show('result');
  const pill = [...document.querySelectorAll('#addList .add-pill')].map(e=>e.textContent);
  return {
    dictLoaded: !!ADDITIVE_DICT,
    adultStars: document.getElementById('aStars').textContent,   // ★5想定
    childLabel: document.getElementById('cLabel').textContent,   // 「良好」(★4)想定
    pillText: pill                                               // 「注目度 中」想定（低→中に上書き）
  };
})();
```
Expected: `dictLoaded:true`、childLabel が「良好」（★4＝上書きが効いている）、pillText に「注目度 中」。
`preview_console_logs(level:error)` が空であること。

- [ ] **Step 6: フォールバック確認（辞書未読込時）**

preview_eval:
```js
(function(){
  const save = ADDITIVE_DICT; ADDITIVE_DICT = null;   // 一時的に辞書なし状態
  const d = { name:'テスト食品', cat:'加工食品',
    additives:[{name:'乳化剤',cat:'乳化剤',level:'低',role:'x',note:'y'}], recommend:null };
  renderResult(d, null);
  const pill = [...document.querySelectorAll('#addList .add-pill')].map(e=>e.textContent);
  ADDITIVE_DICT = save;
  return { pillText: pill };   // 辞書なし→Geminiのまま「注目度 低」想定
})();
```
Expected: pillText に「注目度 低」（フォールバックでGemini値のまま・アプリは壊れない）。

- [ ] **Step 7: dist-web 同期＋回帰テスト**

```bash
cp truth-reader-web.html dist-web/index.html && diff -q truth-reader-web.html dist-web/index.html && echo SYNCED
node scripts/test_additive_dict.mjs
node scripts/test_score_engine.mjs
```
Expected: `SYNCED` → `additive-dict: ALL PASS` → `score-engine: ALL PASS`

- [ ] **Step 8: コミット**

```bash
git add truth-reader-web.html dist-web/index.html
git commit -m "feat(truth-reader): 採点・表示前に添加物辞書で高/中/低を上書き（辞書未読込時はGemini判定にフォールバック）"
```

---

## 次フェーズ（本プラン対象外・別途）

seed辞書を、tr-* 専門エージェント（researcher→risk→kodomo→hanron→editor）で主要添加物100〜150個に拡充し、越さん監修で `additive-levels.json` を確定 → デプロイ。設計書 §8 参照。

## Self-Review（記入済み）

- **Spec coverage**: 方式A上書き(§3,§5)=Task1-2 / データ形式(§4)=Task1 Step2 / 配置additive-dict.js(§5)=Task1 / 表示一致(§6)=Task2 Step4 / エラー処理(§7)=Task2 Step2,6 / テスト(§9)=Task1 Step4・Task2 Step5-7 / スコープ外(§10)遵守（採点重み・FORCE_ONE・Gemini抽出に未変更）/ 成果物(§11)=全Task。辞書本投入(§8)は次フェーズと明記。
- **Placeholder scan**: TBD/TODO等なし。seed辞書の reason は実文（"(seed)"は出典が暫定の明示でプレースホルダではない）。各コードステップは実コード記載。
- **Type consistency**: `lookupLevel(name,dict)->level|null`、`applyAdditiveDict(additives,dict)->配列`、`ADDITIVE_DICT`（読込JSON）、`adds`（上書き後配列）。Task1で定義しTask2で同一シグネチャ使用。dict形 `{additives:[{name,match,level,reason,source}]}` はseedとテストで一致。

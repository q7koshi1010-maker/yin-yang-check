# ★5代替商品レコメンド機能 設計書

- 作成日: 2026-06-21
- 対象: Truth Reader WEB版（truth-reader.pages.dev / ソース truth-reader-web.html）
- 最終決定者: 越さん（加工食品診断士）
- 採用方式: 案A（オフラインで作った静的DBをアプリに同梱）

## 1. 目的・背景

スキャンした商品の点数が低いとき、現状は「代替商品タイプ」（例：無塩せきロースハム）までしか案内できず、「🔜 具体的な商品は近日公開予定」と表示している。これを **実在する★5商品の「商品名＋メーカー」** に置き換える。

採点エンジンは既に完成しているため、本機能の本質は「世の中の商品の原材料データを集めて採点し、★5を抽出する」というデータ取得の仕組みづくりである。

## 2. 確定した要件

- **データ源**: Open Food Facts（公開DB・APIあり・無料）＋ メーカー公式など規約上問題ない範囲。本番アプリ内ではライブのスクレイピングを行わない（収集は手元のスクリプトで実施）。
- **対象ジャンル（MVP・4つ）**:
  1. ハム・ベーコン・ウインナー（食肉加工品）
  2. 明太子・たらこ・魚卵
  3. 食パン・パン類
  4. ドレッシング・調味料
- **★5の定義**: 大人★5かつ子ども★5の両方を満たす商品のみ（＝高・中の添加物ゼロ、低が数個まで。子どもにも安心な最も安全な商品）。
- **EC販売の限定（2026-06-21 追加要件）**: 代替商品は **楽天で現在販売されているものに限る**。楽天で見つからない★5候補は推薦に載せない。
- **見せ方（2026-06-21 変更）**: 商品名＋メーカー＋**楽天の販売ページへのリンク**を表示する。リンクは**アフィリエイトではない普通のリンク**（収益化しない）＝ステマ規制のPR表記は不要だが、外部遷移する旨（「楽天の商品ページが開きます」）は明記する。データ構造は将来アフィリ化できる形にしておく。
- **楽天データ取得**: 楽天販売ページURL・価格は **楽天ウェブサービス「商品検索API（IchibaItem/Search）」** で取得する。利用には**無料の楽天アプリID**が必要（アフィリエイトIDは収益化しないため不要）。越さんは現在未登録のため、別途登録手順を案内する。登録までの間は越さんが楽天URLを手入力する手動方式でも代替可能。
- **監修**: 出力前に越さんが★5候補を1件ずつ確認し、除外/承認できる。

## 3. 全体構成

2つの部品からなる。

### 部品1: 収集スクリプト（手元で実行・本番には乗らない）
```
Open Food Facts API ＋ メーカー公式
  ↓ 原材料テキストを取得
既存のGeminiプロンプトで {添加物名, 高/中/低} に分解
  ↓
共通採点エンジン(score-engine.js)で採点
  ↓ 大人★5 かつ 子ども★5 を抽出
楽天 商品検索API で該当商品を照合 → 販売ページURL・価格を取得
  ↓ 楽天で販売中のものだけ残す（無いものは捨てる）
越さんが最終チェック（除外/承認）
  ↓
recommendations.json（ジャンル別★5リスト・楽天URL付き）を出力
```

### 部品2: アプリ本体（フロント）
```
ユーザーがスキャン → 採点（既存）
  ↓ min(大人,子ども) ≤ 3
スキャン商品のジャンルを判定（キーワード）
  ↓
recommendations.json から同ジャンルの★5を表示（商品名＋メーカー＋「楽天で見る」リンク）
```

## 4. 採点ロジックの共通化（ドリフト防止のリファクタ）

現在 truth-reader-web.html に直書きされている採点コア（`DEDUCT_ADULT` / `DEDUCT_CHILD` / `ptsToStar` / `FORCE_ONE` / `forceOneHits` / `hasForceOne` / `computeScores`）を、新ファイル **`dist-web/score-engine.js`** に切り出す。

- アプリのHTMLは `<script src="score-engine.js">` で読み込む（インラインから移動）。
- 収集スクリプト（Node）は同じ `score-engine.js` を import する。
- これにより「アプリとスクリプトで採点がズレる」事故を構造的に排除する。
- UI専用の文言（FORCE_ONEの why、HIDDEN_NOTES、SCORE_DEF など）は score-engine.js には含めず、HTMLに残す。score-engine.js は純粋な採点計算のみ。
- `score-engine.js` はプレーンJS（CommonJS/ESM構文に依存しない）とし、末尾で `globalThis.ScoreEngine = { computeScores, forceOneHits, FORCE_ONE }` を代入する。ブラウザは `<script src="score-engine.js">` で読み込み `window.ScoreEngine` を参照。Nodeスクリプトは `await import('../dist-web/score-engine.js')` で副作用的に読み込んだ後 `globalThis.ScoreEngine` を参照する。これで1ファイルを両環境で共有できる。

### score-engine.js が公開する関数
- `computeScores(additives) -> {adult, child}`
- `forceOneHits(additives) -> [{name, why}]`
- `FORCE_ONE`（配列）

## 5. 部品1: 収集・採点パイプライン

新規ファイル: **`scripts/build_recommendations.mjs`**（Node / ESM）。手元で `node scripts/build_recommendations.mjs` で実行。

処理手順:
1. 4ジャンルそれぞれのキーワードで Open Food Facts 検索API（`https://world.openfoodfacts.org/cgi/search.pl` JSON）を叩き、原材料テキスト（`ingredients_text_ja` 等）のある商品を収集。
2. 各商品の原材料テキストを **既存のGeminiプロンプト**（dist-web/_worker.js の PROMPT と同一）に通し、`additives[{name, cat, level}]` を取得（＝アプリと同じ添加物判定）。
   - Gemini APIキーは手元の環境変数（.env の GEMINI_API_KEY）から読む。
3. `score-engine.js` の `computeScores` で採点。
4. **大人★5 かつ 子ども★5** の商品だけを残す。
5. 各★5候補を **楽天 商品検索API（IchibaItem/Search、`https://app.rakuten.co.jp/services/api/IchibaItem/Search/20220601`）** で商品名（できればJANコード）照合し、`itemName` / `shopName` / `itemPrice` / `itemUrl` を取得。
   - 楽天で見つからない（販売されていない）候補は除外する（EC販売限定の要件）。
   - 楽天アプリIDは手元の環境変数（.env の RAKUTEN_APP_ID）から読む。未登録の間は、この手順をスキップし越さんが楽天URLを手入力する運用でも可。
   - 楽天API利用規約・レート制限（1秒1リクエスト目安）を守る。
6. 結果一覧（商品名・メーカー・原材料・大人★・子ども★・楽天URL・価格）を標準出力に表示し、越さんが目視で除外/承認。
   - MVPでは「承認待ちJSON」を一旦書き出し、越さんが手で不要行を削除 → 確定、というシンプルな運用でよい。
7. 確定分を `recommendations.json` に出力（ソースと dist-web の両方へ）。

注意・制約:
- Open Food Facts のレート制限・User-Agent 規約を守る（適切な User-Agent ヘッダ、リクエスト間隔）。
- 日本商品の収録が少ないジャンルは、メーカー公式から手動シード（同じ採点を通す）で補う。
- 原材料の自動収集は、Open Food Facts（公開DB）とメーカー公式の原材料記載に限定。楽天・Amazon等のページを原材料目的でスクレイピングはしない（楽天は公式APIのみ利用）。
- 楽天リンクは収益化しない普通のリンク（アフィリエイトIDは付けない）。将来アフィリ化する場合は URL にアフィリIDを付与するだけで拡張可能。

## 6. 部品2: アプリ側の表示

### ジャンル判定
HIDDEN_NOTES と同じ方式。Geminiが返す `data.cat` ＋ `data.name` にキーワードが含まれるかで4ジャンルに分類する関数 `matchRecoCategory(data) -> categoryKey|null` を追加。

### データ読み込み
アプリ起動時に `recommendations.json` を `fetch`。失敗時は `null` を保持し、後続はフォールバック。

### 表示ロジック（既存 recoBox を拡張）
- 既存トリガー（`min(data.score, data.scoreChild) <= 3`）を流用。
- スキャン商品のジャンルを `matchRecoCategory` で判定。
- 該当ジャンルの★5商品が1件以上あれば、既存の「代替タイプ」見出しの下に、具体的な★5商品を最大3〜5件表示。各件は **商品名＋メーカー＋価格＋「楽天で見る」リンク**。
- リンクは `target="_blank" rel="noopener noreferrer"`。「楽天の商品ページが開きます」の一言を添える。
- 該当なし or ★5が0件 or JSON未読込のときは、**現状どおり**タイプ名のみ表示（壊れない）。

## 7. データ形式

`dist-web/recommendations.json`:
```json
{
  "updated": "2026-06-21",
  "source": "Open Food Facts + メーカー公式（越さん監修）／リンク=楽天 商品検索API",
  "categories": {
    "ham": {
      "label": "ハム・ベーコン・ウインナー",
      "keywords": ["ハム", "ベーコン", "ウインナー", "ソーセージ"],
      "products": [
        {
          "name": "無塩せきロースハム",
          "maker": "○○食品",
          "adult": 5,
          "child": 5,
          "price": 498,
          "url": "https://item.rakuten.co.jp/..."
        }
      ]
    },
    "roe":      { "label": "明太子・たらこ・魚卵", "keywords": ["明太子","たらこ","数の子","いくら","魚卵"], "products": [] },
    "bread":    { "label": "食パン・パン類", "keywords": ["食パン","パン"], "products": [] },
    "dressing": { "label": "ドレッシング・調味料", "keywords": ["ドレッシング","ぽん酢","たれ","調味料"], "products": [] }
  }
}
```
- `url`（楽天販売ページ・必須）／`price`（円・任意）を持つ。`url` が無い商品は載せない（EC販売限定）。
- 将来アフィリ化する場合は `url` をアフィリエイトリンクに差し替えるだけで拡張できる。

## 8. エラー処理

- `recommendations.json` の fetch 失敗 → `RECO_DB = null`。recoBox は既存のタイプ名表示にフォールバック。
- ジャンル該当なし or products 空 → タイプ名表示にフォールバック。
- いずれもコンソールに warn を出すのみでアプリは継続。

## 9. テスト

1. **採点共通化の同一性テスト**: score-engine.js 切り出し前後で、既知の添加物セット（亜硝酸入り＝★1、リン酸塩中＋調味料低＝大人★5/子ども★4、6系統FORCE_ONE、誤検出ケース赤102/BHT）の点数が変わらないことを確認。
2. **ジャンル判定テスト**: 各ジャンルの代表商品名→正しいキー、誤検出チェック（無関係商品→null）。
3. **描画テスト**: ハム（低スコア）をスキャンした想定で、recoBox に★5商品名＋メーカー＋価格＋「楽天で見る」リンクが出ることをプレビューで確認。リンクの `href`/`target`/`rel` も確認。JSON未読込時にフォールバックすることも確認。

## 10. 楽天ウェブサービス登録（越さんの作業・実装の前提）

リンク・価格を自動取得するには無料の楽天アプリIDが必要（越さんは未登録）。手順は別途案内するが、概要：
1. 楽天会員でログイン → 楽天ウェブサービス（webservice.rakuten.co.jp）でアプリ新規登録 → **アプリID**発行（無料・即時）。
2. 収益化しないため**アフィリエイトIDは不要**。
3. 発行されたアプリIDを `.env` に `RAKUTEN_APP_ID=...` として保存（コードには直書きしない）。
- 登録完了までは手動URL入力で代替可能なので、登録は実装と並行で進めてよい。

## 11. スコープ外（YAGNI）

- アフィリエイト収益化（普通のリンクで開始。`url` 差し替えで将来拡張）
- 本番でのライブAPI／ライブスクレイピング（楽天APIも収集スクリプト側＝オフラインでのみ使用）
- Amazon等 楽天以外のEC
- ユーザースキャンの蓄積・保存
- MVP4ジャンル以外
- ★5自動更新の定期実行（当面は手動再実行）

## 12. 想定する成果物（実装計画で詳細化）

- `dist-web/score-engine.js`（新規・採点コア共通化）
- truth-reader-web.html / dist-web/index.html の採点部分を score-engine.js 読み込みに置換、recoBox 拡張（商品名＋メーカー＋価格＋楽天リンク）、matchRecoCategory 追加、RECO_DB 読み込み追加
- `scripts/build_recommendations.mjs`（新規・収集採点＋楽天照合スクリプト）
- `dist-web/recommendations.json`（新規・★5データ＝楽天URL付き。初回は4ジャンルを越さん監修で投入）
- テスト（採点同一性・ジャンル判定・描画＋リンク）

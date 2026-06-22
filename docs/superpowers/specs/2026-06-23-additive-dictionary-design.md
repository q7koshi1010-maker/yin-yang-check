# 添加物「高/中/低」判定辞書 設計書

- 作成日: 2026-06-23
- 対象: Truth Reader WEB版（truth-reader.pages.dev / ソース truth-reader-web.html・採点は score-engine.js）
- 最終決定者: 越さん（加工食品診断士）
- 採用方式: A（辞書で高/中/低を「上書き」する・決定論的フロント）

## 1. 目的・背景

現在、各添加物の「高/中/低」（注目度＝危険度の目安）は **Gemini（AI）がプロンプトの例〜15個を頼りに毎回判定**しており、同じ添加物でも判定がブレうる。これを **越さん監修の辞書で確定**し、主要添加物は毎回必ず同じ判定にする（一貫性・正確性・専門家監修の反映）。

FORCE_ONE（一発★1の6系統）と採点エンジン（減点幅・★閾値）は完成済みで、本件はその間を埋める「高/中/低の確定」を担う。

## 2. 確定した要件

- **強化対象**: 高/中/低の判定（辞書化）。
- **辞書の範囲**: スーパーの原材料欄に頻出する主要添加物 約100〜150個（後から拡張可能）。
- **辞書の作り方**: 専門AIチーム（tr-*）が越さんの一次資料から下書き→越さんが確認・修正。
- **使い方**: 方式A＝Geminiが抽出した添加物名を辞書で照合し、見つかれば辞書の高/中/低で**上書き**。辞書に無い添加物は従来どおりGeminiのレベルを使用。
- **役割分担**: 辞書＝高/中/低。FORCE_ONE＝一発★1（既存のまま）。採点重み・★閾値は変更しない。

## 3. 全体構成

### 部品1: 辞書データ `additive-levels.json`
主要添加物の一覧。直下＝ソース、dist-web＝コピー（recommendations.json と同じ同期方式）。

### 部品2: 上書きロジック（アプリ側・決定論的）
```
Gemini が原材料から additives[{name, cat, level, role, note}] を抽出
  ↓
applyAdditiveDict(additives): 各 name を辞書 match で照合
  ↓ ヒット → level を辞書値で上書き / ミス → Gemini の level のまま
computeScores(上書き後) で採点（既存）＋ FORCE_ONE で★1（既存）
  ↓
添加物カードのバッジも上書き後 level で表示（採点と表示が一致）
```

## 4. データ形式 `additive-levels.json`

```json
{
  "updated": "2026-06-23",
  "source": "越さんの加工食品診断士データ（渡辺雄二／加工食品診断士養成講座／添加物書籍データ）",
  "additives": [
    {
      "name": "ソルビン酸K",
      "match": ["ソルビン酸"],
      "level": "高",
      "reason": "保存料。動物実験で…（やさしい1文）",
      "source": "watanabe:◯◯-◯◯"
    },
    {
      "name": "リン酸塩",
      "match": ["リン酸塩", "リン酸Na", "リン酸ナトリウム"],
      "level": "中",
      "reason": "カルシウムの吸収を妨げる指摘…",
      "source": "講座:◯◯"
    }
  ]
}
```
- `name`: 代表表記（記録・人間可読用）。
- `match`: 照合キー配列。添加物名にこのいずれかが**部分一致**したら採用（`発色剤(亜硝酸Na)` でも `亜硝酸` で引ける）。
- `level`: `高` | `中` | `低`。★1は辞書に入れず FORCE_ONE で処理（二重管理回避）。
- `reason` / `source`: 監修・文書化用（当面UIには出さない。将来オプションで表示可）。

### 照合規則
- 1つの添加物名に対し、`match` キーが部分一致する最初のエントリを採用。
- 具体的・長いキーほど配列・リスト上で先に来るよう並べる（`リン酸塩` を `リン酸` より先、など誤マッチ回避）。
- 大文字小文字・全半角はデータ側で吸収（必要に応じて両方を match に入れる）。

## 5. 上書きロジックの配置

- 辞書照合は **データ＋小さな関数**であり、純粋採点（score-engine.js）とは責務が別。新ファイル **`additive-dict.js`** に置く。
- 公開関数:
  - `applyAdditiveDict(additives, dict) -> additives'`（各要素の level を上書きしたコピー配列を返す。元配列は破壊しない）
  - `lookupLevel(name, dict) -> '高'|'中'|'低'|null`
- `additive-dict.js` も `score-engine.js` と同様、`globalThis.AdditiveDict = { applyAdditiveDict, lookupLevel }` で公開し、ブラウザ `<script src>` と Node `import` の両対応。
- アプリ: 起動時に `additive-levels.json` を fetch（`ADDITIVE_DICT`。失敗時 null）。`renderResult` 内で `computeScores` 呼び出しの前に `const adds = ADDITIVE_DICT ? applyAdditiveDict(data.additives, ADDITIVE_DICT) : data.additives;` とし、以降の採点・カード表示はこの `adds` を使う。

## 6. 表示

- 添加物カードの「注目度 高/中/低」バッジは上書き後 level で表示（採点と一致させる）。
- 「役割」「ひとこと」文は当面 Gemini 生成のまま（辞書 `reason` への差し替えは将来オプション）。

## 7. エラー処理

- `additive-levels.json` 読込失敗 → `ADDITIVE_DICT = null` → 上書きせず Gemini level を使用（現行動作。アプリ継続）。
- 辞書に無い添加物 → Gemini level のまま。
- いずれも console.warn のみ。

## 8. 辞書の作成パイプライン（部品1の中身づくり）

専門AIチーム（既存の tr-* サブエージェント）を用いる。一次資料はフォルダ内の `「食べてはいけない」「食べてもいい」添加物【渡辺雄二】.rtf` / `加工食品診断士養成講座テキスト.docx|rtf` / `添加物書籍データ.docx|rtf`。

1. **tr-tenkabutsu-researcher**: 主要添加物（約100〜150）を列挙し、各々の用途・危険度・海外規制・子ども関連の事実を出典つきで収集。
2. **tr-risk-hyoteika**: 共通スコアカードに沿って 高/中/低 を機械的に付与。
3. **tr-kodomo-eikyo**: 子ども目線で「高に上げるべきか」を助言（辞書 level は大人/子ども共通の1値。子ども要因は level 判断に織り込む。採点の子ども厳しさは DEDUCT_CHILD 側で既に担保）。
4. **tr-hanron-kensho**: 盛りすぎ・出典なし・都市伝説を弾く品質ゲート（オオカミ少年化防止）。
5. **tr-kijun-editor**: `additive-levels.json` に確定＋やさしい reason 文を整える。
6. **越さん**: 最終確認・修正 → 確定。

※ レベル判定の一貫性のため、score-engine の高中低の意味（高=発がん性・毒性・海外規制例 等／中=摂りすぎ注意／低=自然由来・一般的）をスコアカードの軸に踏襲する。

## 9. テスト

1. **照合ユニットテスト**（`additive-dict.js`）: 別名一致（`発色剤(亜硝酸Na)`→該当）、部分一致の優先順位（`リン酸塩` が `リン酸` より先）、誤検出なし（無関係名→null）、元配列を破壊しないこと。
2. **上書き回帰テスト**: 既知添加物セット→辞書適用後の level が期待どおり、かつ `computeScores` の点数が期待どおり。辞書に無い添加物は Gemini level 維持。
3. **ブラウザ確認**: 商品をスキャンした想定で、カードのバッジと2軸スコアが辞書どおりに出る。辞書未読込時のフォールバックも確認。

## 10. スコープ外（YAGNI）

- 採点重み（DEDUCT）・★閾値の変更。
- Gemini 抽出（添加物名・role・note 生成）の置き換え。
- ★1の FORCE_ONE からの移行（辞書は高/中/低のみ）。
- 辞書 reason 文の UI 表示（将来オプション）。
- 初回100〜150個を超える網羅。

## 11. 成果物（実装計画で詳細化）

- `additive-dict.js`（新規・照合/上書きロジック、globalThis.AdditiveDict）＋ dist-web コピー。
- `additive-levels.json`（新規・辞書データ。初回は seed 数件→後で tr-* チームが100〜150個に拡充）＋ dist-web コピー。
- `truth-reader-web.html` / `dist-web/index.html`: `<script src="additive-dict.js">` 追加、`ADDITIVE_DICT` 読込、`renderResult` で `applyAdditiveDict` を採点前に適用。
- `scripts/test_additive_dict.mjs`（新規・照合/上書き/採点回帰テスト、直下=dist-webコピー一致チェック）。
- 辞書本投入は別フェーズ（tr-* エージェント運用＋越さん監修）。

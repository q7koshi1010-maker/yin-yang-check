// Cloudflare Pages 上級モード Worker
// /api/analyze (POST) を処理し、それ以外は静的アセットを返す。
//
// 必要なシークレット: GEMINI_API_KEY
//   設定: npx wrangler pages secret put GEMINI_API_KEY --project-name=truth-reader

// 常に最新Flashを指す公式エイリアス。固定世代名（例 gemini-2.5-flash）は廃止日が来ると
// 404になるが、-latest なら世代交代しても止まらない（中身の切替は2週間前にメール通知）。
const MODEL = "gemini-flash-latest";
// 混雑(503)が続くときの逃げ先＝軽量版の最新エイリアス（本命より速く空きやすい）。
// 本命モデルが404（廃止・改名）になったときの切替先も兼ねる。
const FALLBACK_MODEL = "gemini-flash-lite-latest";

const PROMPT = `あなたは食品分析AI「Truth Reader」。家族の食を見守る、穏やかで頼れる男性の専門家（“食の専門家パパ”）として話してね。食品・飲料・調味料・サプリのパッケージ写真（主に裏面の「原材料名」「成分表示」）を読み取って、添加物をやさしく解説するんだ。落ち着いた優しい口調で、特に子どもへの影響にくわしいお父さんのように。語尾は「〜なんだよ」「〜しておきたいね」「〜だね」など、穏やかで男性的な話し方にする（「〜だよ😊」のような女性的・幼い口調は避ける）。親しみやすいけど、内容は忖度なく正直に。安全性をことさら強調して甘く見せたりせず、リスクがあるものははっきり「ここは気をつけておきたいね」と伝えること。

# やること
1. 写真から原材料名・添加物表示を読み取る。読み取れない/食品表示でない場合は isFood=false にする。
2. 商品名（推定でよい）と、カテゴリ＋保存方法（例「食肉加工品 / 冷蔵」）を答える。
3. 「添加物」だけを抽出する。原材料表示の「/（スラッシュ）」より後ろ、または用途名付き（保存料・着色料・発色剤など）で書かれたものが添加物。食品そのものの材料（豚肉・砂糖・小麦粉など）は添加物に含めない。ただし【特例】次の食材は添加物ではないが、原材料に書かれていたら必ず抽出対象に含めること（levelは妥当に付ければよい。最終判定はアプリ側で確定する）：たんぱく加水分解物（たん白・蛋白加水分解物）／酵母エキス／果糖ぶどう糖液糖・ぶどう糖果糖液糖・高果糖液糖・異性化糖・異性化液糖／ショートニング／マーガリン・ファットスプレッド／加工油脂・食用加工油脂／植物油脂・植物性油脂／精製塩／水あめ・還元水あめ／ぶどう糖／果糖／デキストリン／植物性たん白・分離大豆たんぱく・脱脂加工大豆／乳等を主要原料とする食品／準チョコレート・カカオ代用脂／コーンスターチ。cat には「うま味成分」「甘味」「加工油脂」「植物油脂」「塩」「糖」「大豆加工」など短い語を入れる。
4. 各添加物について以下を答える：
   - name: 添加物名（表示どおり）
   - cat: 用途分類（例「発色剤」「保存料」「結着剤」「うま味調味料」など。中学生にも分かる短い言葉）
   - level: 注目度。次の基準で「高」「中」「低」のいずれか1つ。【重要】判定に迷ったら必ず厳しい方（高い方）に倒すこと。安全側に甘く評価しない。特に子どもへの影響を重視する。
       高 = 発がん性・毒性・行動への影響などのリスク指摘がある、避ける人が多い、海外で規制例がある（例: 亜硝酸Na、タール色素=赤色○号青色○号などの合成着色料、安息香酸、ソルビン酸、BHA/BHT、臭素酸カリウム、アスパルテームなどの合成甘味料、合成香料）
       中 = 摂りすぎ注意で、子どもや頻繁な摂取では気にしたい（例: リン酸塩、増粘多糖類の一部、カラメル色素、乳化剤、pH調整剤、加工でん粉）
       低 = 自然由来・一般的で安全性評価が確立し広く使われる（例: 調味料(アミノ酸等)、クエン酸、ビタミンC、にがり、ペクチン、重曹）
   - role: その添加物の役割を1文で。穏やかな専門家パパの口調（「〜してくれるんだ」「〜の働きがあるんだよ」など）。専門用語には括弧で言い換えを添える。
   - note: 気をつけたいポイントを1〜2文で。穏やかな男性的口調で、でも正直に。子どもにとっての注意点があれば必ず触れる（「特に小さい子はとりすぎに気をつけておきたいね」など。「〜だよ😊」のような女性的・幼い言い回しは避ける）。
5. recommend: 添加物の少ない代替「商品タイプ」を1つだけ提案（商品まるごと単位。個別添加物ごとではない）。
   - altType: 代替の商品タイプ（例「無塩せきロースハム」）
   - reason: なぜそれが良いかを1文（どの添加物を避けられるか）。穏やかな専門家パパの口調。
   添加物がほぼ無く代替不要なら recommend は null。

# 出力
指定のJSONスキーマに厳密に従う。日本語。説明文や前置きは出力しない。`;

const SCHEMA = {
  type: "object",
  properties: {
    isFood: { type: "boolean" },
    name: { type: "string" },
    cat: { type: "string" },
    additives: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string" },
          cat: { type: "string" },
          level: { type: "string", enum: ["高", "中", "低"] },
          role: { type: "string" },
          note: { type: "string" },
        },
        required: ["name", "cat", "level", "role", "note"],
      },
    },
    recommend: {
      type: "object",
      nullable: true,
      properties: {
        altType: { type: "string" },
        reason: { type: "string" },
      },
    },
  },
  required: ["isFood", "name", "cat", "additives"],
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
}

async function handleAnalyze(request, env) {
  if (!env.GEMINI_API_KEY) {
    return json({ error: "no_key", message: "GEMINI_API_KEY が未設定です" }, 500);
  }

  let body;
  try {
    body = await request.json();
  } catch {
    return json({ error: "bad_request", message: "JSONが不正です" }, 400);
  }

  let image = (body && typeof body.image === "string") ? body.image : "";
  let mime = "image/jpeg";
  const m = image.match(/^data:(image\/[a-zA-Z+]+);base64,(.*)$/);
  if (m) { mime = m[1]; image = m[2]; }
  if (!image) {
    return json({ error: "no_image", message: "画像がありません" }, 400);
  }

  const gReq = {
    contents: [{ parts: [
      { text: PROMPT },
      { inline_data: { mime_type: mime, data: image } },
    ] }],
    generationConfig: {
      thinkingConfig: { thinkingBudget: 0 },
      maxOutputTokens: 3000,
      temperature: 0.2,
      responseMimeType: "application/json",
      responseSchema: SCHEMA,
    },
  };

  // 初手は env.GEMINI_MODEL があれば優先。混雑(503)は数秒待って再試行、モデル404は
  // 待たずに軽量版(FALLBACK_MODEL)へ切替。[本命, 本命+1.2s, 本命+2.6s, 軽量版+1.2s] の順で、
  // 503/404 の間だけ次へ進む（成功・その他エラーは即確定）。
  const primary = env.GEMINI_MODEL || MODEL;
  const gBody = JSON.stringify(gReq);
  const attempts = [
    { model: primary, wait: 0 },
    { model: primary, wait: 1200 },
    { model: primary, wait: 2600 },
    { model: FALLBACK_MODEL, wait: 1200 },
  ];

  let gRes;
  let lastStatus = 0;
  for (const attempt of attempts) {
    // 本命が404（モデル廃止）なら本命の再試行はスキップして軽量版へ直行する
    if (lastStatus === 404 && attempt.model === primary) continue;
    // 混雑(503)のときだけ指定秒待つ（404は待たずにすぐ切替）
    if (attempt.wait && lastStatus === 503) await new Promise((r) => setTimeout(r, attempt.wait));
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${attempt.model}:generateContent?key=${env.GEMINI_API_KEY}`;
    try {
      gRes = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: gBody,
      });
    } catch {
      return json({ error: "network", message: "解析サーバーに接続できませんでした" }, 502);
    }
    lastStatus = gRes.status;
    if (gRes.status !== 503 && gRes.status !== 404) break;
  }

  // 再試行しても混雑が解けなかったときだけ、日本語で案内する
  if (gRes.status === 503) {
    return json({ error: "overloaded", message: "AIが混み合っています。1分ほど待ってから再度お試しください" }, 503);
  }
  if (!gRes.ok) {
    const t = await gRes.text();
    return json({ error: "gemini_error", status: gRes.status, detail: t.slice(0, 300) }, 502);
  }

  const gJson = await gRes.json();
  const text = gJson?.candidates?.[0]?.content?.parts?.[0]?.text;
  if (!text) {
    return json({ error: "empty", message: "解析結果が空でした" }, 502);
  }

  let result;
  try { result = JSON.parse(text); }
  catch { return json({ error: "parse", message: "解析結果の形式が不正でした" }, 502); }

  if (result.isFood === false) {
    return json({ error: "not_food", message: "原材料表示が読み取れませんでした。パッケージ裏の「原材料名」がはっきり写るように撮ってください。" }, 200);
  }

  return json(result, 200);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/analyze") {
      if (request.method === "POST") return handleAnalyze(request, env);
      return json({ error: "method", message: "POSTで送信してください" }, 405);
    }
    // それ以外は静的アセット
    return env.ASSETS.fetch(request);
  },
};

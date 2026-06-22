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

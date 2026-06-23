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

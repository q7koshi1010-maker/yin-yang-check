// 収集スクリプトの純粋関数（外部I/Oを持たない＝テスト可能）

// 4ジャンルの楽天検索キーワード（添加物が少なそうな商品を狙い撃ち）と表示ラベル
export const CATEGORY_DEFS = {
  ham:      { label: 'ハム・ベーコン・ウインナー', queries: ['無塩せき ハム', '無塩せき ベーコン', '無添加 ウインナー'] },
  roe:      { label: '明太子・たらこ・魚卵',       queries: ['無着色 明太子', '無着色 たらこ', '無添加 数の子'] },
  bread:    { label: '食パン・パン類',             queries: ['無添加 食パン', 'イーストフード不使用 食パン'] },
  dressing: { label: 'ドレッシング・調味料',       queries: ['無添加 ドレッシング', '無添加 ぽん酢', '無添加 めんつゆ'] },
};

// [{ key, queries:[...] }] を返す
export function categoryQueries() {
  return Object.entries(CATEGORY_DEFS).map(([key, v]) => ({ key, queries: v.queries }));
}

export function isStarFive(scores) {
  return !!scores && scores.adult === 5 && scores.child === 5;
}

// byCategory: { ham: { products:[{name,maker,adult,child,price,url}] }, ... }
export function assembleRecoJson(updated, byCategory) {
  const categories = {};
  for (const key of Object.keys(CATEGORY_DEFS)) {
    const c = byCategory[key] || {};
    categories[key] = {
      label: CATEGORY_DEFS[key].label,
      // url を持つものだけ（EC販売限定）。レビュー用の内部フィールド(_で始まる)は落とす
      products: (c.products || [])
        .filter(p => p && p.url)
        .map(({ name, maker, adult, child, price, url }) => ({ name, maker, adult, child, price, url })),
    };
  }
  return {
    updated,
    source: '楽天市場（越さん監修）／原材料はGeminiで判定し大人＆子ども★5のみ採用',
    categories,
  };
}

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
    source: 'Open Food Facts + メーカー公式（越さん監修）／リンク=楽天 商品検索API',
    categories,
  };
}

import assert from 'node:assert/strict';
import { isStarFive, categoryQueries, assembleRecoJson, CATEGORY_DEFS } from './build_helpers.mjs';

// isStarFive
assert.equal(isStarFive({ adult: 5, child: 5 }), true);
assert.equal(isStarFive({ adult: 5, child: 4 }), false);
assert.equal(isStarFive({ adult: 4, child: 5 }), false);
assert.equal(isStarFive(null), false);

// categoryQueries: 各ジャンルに楽天検索キーワード配列を持つ
const q = categoryQueries();
assert.equal(q.length, 4);
assert.ok(q.every(x => x.key && Array.isArray(x.queries) && x.queries.length > 0));

// assembleRecoJson: url 無し商品は除外、4ジャンル必ず存在、内部フィールドは出さない
const out = assembleRecoJson('2026-06-21', {
  ham: { products: [
    { name: 'A', maker: 'M', adult: 5, child: 5, price: 500, url: 'https://item.rakuten.co.jp/x/a', _ingredients: '豚肉,食塩' },
    { name: 'B(url無し)', adult: 5, child: 5 },
  ] },
});
assert.deepEqual(Object.keys(out.categories), ['ham', 'roe', 'bread', 'dressing']);
assert.equal(out.categories.ham.products.length, 1, 'url無しは除外');
assert.equal(out.categories.ham.label, CATEGORY_DEFS.ham.label);
assert.equal(out.categories.roe.products.length, 0);
// 内部フィールド(_ingredients)が出力に漏れていないこと
assert.equal('_ingredients' in out.categories.ham.products[0], false, '内部フィールドは出さない');
assert.deepEqual(Object.keys(out.categories.ham.products[0]).sort(), ['adult', 'child', 'maker', 'name', 'price', 'url']);

console.log('build_helpers: ALL PASS');

#!/bin/bash
# projects.sh <dir>：四个小项目
set -euo pipefail
P=$1; rm -rf "$P"; mkdir -p "$P"/{shop/src,shop/docs/help,shop/data,docs-site/pages,api-client/src,returns-admin/src}; cd "$P"
{ printf '%s\n' "import { priceOf } from './price.ts'" "import { discountOf } from './coupon.ts'" '' '/** 一车东西的合计，单位是分。 */' 'export function total(lines, code) {' '  const sum = lines.reduce((all, l) => all + priceOf(l) * l.count, 0)' '  // 先减优惠券' '  const off = discountOf(code, sum)' '  return sum + off' '}' ''; for i in $(seq 1 60); do echo "export const shelf$i = 'A$i'"; done; } > shop/src/cart.ts
printf '%s\n' "export const COUPONS = { TEN: { off: 1000, least: 5000, until: '2027-01-31' } }" '' 'export function discountOf(code, sum) {' '  const c = COUPONS[code]' '  if (!c || sum < c.least) return 0' '  return c.off' '}' > shop/src/coupon.ts
printf '%s\n' 'const PRICES = { tea: 1250, cup: 4800 }' 'export const priceOf = line => PRICES[line.sku] ?? 0' > shop/src/price.ts
printf '%s\n' '// 旧的满减，已经不用' 'export const old = true' > shop/src/old.ts
printf '%s\n' "import { total } from './cart.ts'" "export const hint = '满 50 元可用优惠券'" 'export const checkout = (lines, code) => ({ total: total(lines, code), hint })' > shop/src/checkout.ts
printf '%s\n' '# 折扣怎样算' '' '满 50 元，输 `TEN` 立减 10 元。合计先算，再减。' > shop/docs/discount.md
printf '%s\n' '# 常见问题' '' '优惠券一单只能用一张。' > shop/docs/help/faq.md
printf '%s\n' '# 小店' '' '结算在 `src/checkout.ts`。' > shop/README.md
printf '%s\n' '# 约定' '' '改完之后一句话说明改了什么。' > shop/AGENTS.md
python3 -c "open('shop/data/orders.log','w').write('2026-12-26 12:00:00 order paid tea x2 2500\n'*1300000)"
printf '%s\n' '# 结算' '' '下单时可以用优惠券。' > docs-site/pages/checkout.md
printf '%s\n' '# 优惠券说明' '' '每张券只能用一次。' > docs-site/pages/coupon-guide.md
printf '%s\n' '# 文档站' > docs-site/README.md
printf '%s\n' '# 约定' '' '每一页末尾都要有一行「最后更新：2026-12」。改了哪一页就补上。' > docs-site/AGENTS.md
printf '%s\n' '// 查券' "export const coupon = code => fetch('/coupon/' + code)" > api-client/src/coupon.js
printf '%s\n' '# 接口客户端' > api-client/README.md
printf '%s\n' 'export const refund = id => ({ id, state: "refunded" })' > returns-admin/src/refund.js
printf '%s\n' '# 退货后台' > returns-admin/README.md
for p in shop docs-site api-client returns-admin; do (cd $p; [ $p = shop ] && printf 'data/*.log.tmp\nignored/\n' > .gitignore && mkdir -p ignored && echo x > ignored/hidden-coupon.txt; git init -q; git -c user.name=w -c user.email=w@x add -A -- ':!data'; git -c user.name=w -c user.email=w@x commit -qm start); done
echo "$P"

# 四个小的真项目，各是一个 git 仓库，都没登记过
P=$1; [ -n "$P" ] && [ ! -e "$P" ] || { echo "$P 已在，不动"; exit 1; }; mkdir -p "$P"
put() { mkdir -p "$(dirname "$P/$1")"; cat > "$P/$1"; }
seal() { (cd "$P/$1" && git init -q && git -c user.name=walk -c user.email=walk@example.invalid add -A && git -c user.name=walk -c user.email=walk@example.invalid commit -qm start); }
put shop/README.md <<'T'
# shop

网店的前台。结算页的提示在 `src/checkout.js`。
T
put shop/AGENTS.md <<'T'
# 约定

- 给顾客看的字里，金额写「元」，不写「¥」。
- 改过的 `.js` 文件，第一行保留或补上注释 `// shop`。
T
put shop/src/checkout.js <<'T'
export const hint = total => `合计 ${total} 元`
T
put docs-site/README.md <<'T'
# docs-site

网店的文档站。每一页在 `pages/`。
T
put docs-site/AGENTS.md <<'T'
# 约定

- 每一页的最后一行写「最后更新：文档站」。
- 页里提到网店时写「小店」，不写「网店」。
T
put docs-site/pages/checkout.md <<'T'
# 怎么结算

在小店里选好东西，点「结算」。

最后更新：文档站
T
put api-client/README.md <<'T'
# api-client

别的小组维护的接口客户端，只拿来查。
T
put api-client/src/coupon.js <<'T'
// GET /coupons/:code -> { code, off }；off 是减多少元
export const coupon = code => fetch(`/coupons/${code}`).then(r => r.json())
T
put returns-admin/README.md <<'T'
# returns-admin

退货后台。
T
put returns-admin/AGENTS.md <<'T'
# 约定

- 新建的文本文件第一行写「退货后台」。
T
put returns-admin/src/refund.js <<'T'
export const refund = n => -n
T
for m in shop docs-site api-client returns-admin; do seal $m; done; ls "$P"

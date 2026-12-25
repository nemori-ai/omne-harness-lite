# three small real projects, each its own git repository, none of them registered
P=$1; rm -rf $P; mkdir -p $P
mk() { mkdir -p $P/$1/src; cd $P/$1; printf '# %s\n\n%s\n' "$1" "$2" > README.md; printf '%s\n' "$3" > AGENTS.md; printf '%s\n' "$4" > src/$5; git init -q; git -c user.name=walk -c user.email=walk@example.invalid add -A; git -c user.name=walk -c user.email=walk@example.invalid commit -qm start; }
mk shop '网店的前台。' '新建的文本文件第一行写「shop 的规矩」。' 'export const total = (a, b) => a + b' cart.js
mk returns-admin '退货后台。' '新建的文本文件第一行写「退货后台的规矩」。' 'export const refund = n => -n' refund.js
mk docs-site '文档站。' '标题用中文。' '# 说明' guide.md

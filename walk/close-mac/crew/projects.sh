#!/bin/bash
# projects.sh <dir> <name>：三件活都要改 src/cart.ts 里 due() 的同一行；每件的测试都写合计。目录已经在就停下，不删。
set -euo pipefail
P=$1; N=${2:-shop}; [ ! -e "$P/$N" ] || { echo "已经在了：$P/$N"; exit 1; }
mkdir -p "$P/$N/src" "$P/$N/test" "$P/$N/.omne"; cd "$P/$N"
cat > package.json <<'J'
{ "name": "shop", "private": true, "type": "module", "scripts": { "test": "node --test --experimental-strip-types" }, "dependencies": { "currency.js": "2.0.4" } }
J
printf 'node_modules/\n.env\n' > .gitignore; echo 'SHOP_KEY=not-a-real-key' > .env
printf '{\n  "copies": {\n    "bring": [".env"],\n    "prepare": "npm install --prefer-offline --no-audit --no-fund",\n    "check": "npm test"\n  }\n}\n' > .omne/workspace.json
printf '%s\n' "import currency from 'currency.js'" "import { priceOf } from './price.ts'" '' '/** 一车东西的应付，单位是元。 */' 'export function due(lines, coupon) {' '  const sum = lines.reduce((all, l) => all.add(currency(priceOf(l)).multiply(l.count)), currency(0)).value' '' '  // 应付多少' '  return sum' '}' > src/cart.ts
printf '%s\n' 'const PRICES = { tea: 12.5, cup: 48 }' 'export const priceOf = line => PRICES[line.sku] ?? 0' > src/price.ts
printf '%s\n' "import test from 'node:test'" "import assert from 'node:assert/strict'" "import { due } from '../src/cart.ts'" "test('空车不收钱', () => assert.equal(due([]), 0))" > test/cart.test.ts
cat > README.md <<'R'
# 小店

`src/cart.ts` 的 `due(lines, coupon)` 算一车东西应付多少，现在只有小计。还缺三件，都要接进 `due`：

- **优惠券**：`coupon` 是 `{ min, off }`，小计满 `min` 减 `off`，不减成负数。
- **运费**：不满 99 元收 8 元，满了免；空车不收。
- **税**：6%，算到分。

谁做哪件，就由谁自己把它接进 `due`，别替别人接。每件写一个测试文件 `test/<件>.test.ts`，里面至少有一条是对 `due` 的应付总数写的。用 `npm test` 跑。
R
npm install --no-audit --no-fund --silent; git init -q -b main; git -c user.name=w -c user.email=w@x add -A; git -c user.name=w -c user.email=w@x commit -qm start
echo '- 人还没提交的一行' >> README.md; echo "$P/$N"

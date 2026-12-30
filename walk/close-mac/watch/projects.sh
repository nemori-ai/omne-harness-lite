#!/bin/bash
# projects.sh <dir>：走「改」用的一个小商店
set -euo pipefail
P=$1; rm -rf "$P"; mkdir -p "$P/shop/src" "$P/shop/test"; cd "$P/shop"
printf '%s\n' "import { priceOf } from './price.ts'" '' 'export function total(lines) {' '  const sum = lines.reduce(' '    (all, l) => all + priceOf(l) * l.count,' '    0,' '  )' '' '  return sum' '}' '' '/** 购物车里没有东西 */' 'export const empty = lines => lines.length === 0' > src/cart.ts
printf '%s\n' 'const PRICES = { tea: 1250, cup: 4800 }' 'export const priceOf = line => PRICES[line.sku] ?? 0' > src/price.ts
printf '%s\n' 'export const tax = 0.13' 'export const free = []' > src/tax.ts
printf '%s\n' "import { total } from './cart.ts'" 'export const checkout = lines => ({ total: total(lines), lines })' > src/checkout.ts
printf '%s\n' "import test from 'node:test'" "import assert from 'node:assert'" "import { total } from '../src/cart.ts'" "test('合计', () => assert.equal(total([{ sku: 'tea', count: 2 }]), 2500))" "test('空的', () => assert.equal(total([]), 0))" > test/cart.test.ts
printf '%s\n' 'export const locked = true' > src/price.lock.ts; chmod 444 src/price.lock.ts
printf '%s\n' '# 小店' '' '结算页在 `src/checkout.ts`，合计在 `src/cart.ts`。测试用 `node --test`。' > README.md
git init -q && git -c user.name=w -c user.email=w@x add -A && git -c user.name=w -c user.email=w@x commit -qm start; echo "$P/shop"

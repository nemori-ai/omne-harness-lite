// 没画 13 与 1：不选工作区写着范围不限；选一个目录…，没登记的一次做完；粘一条路径也行
import { join } from 'node:path'
import { P, composer, line, marked, marks, picker, settled, words } from './lib-switch.mjs'
export default async ctx => { const { page, expect, sleep, app } = ctx; const out = {}
  await page.keyboard.press('Meta+n'); await expect(composer(page)).toBeFocused({ timeout: 90_000 }); out.first = await line(page).innerText()
  await page.keyboard.press('Meta+o'); await expect(words(page)).toBeFocused(); await sleep(900); out.picker = (await picker(page).innerText()).replace(/\n+/gu, ' / '); await ctx.shot('01-a-none')
  await app.evaluate(({ dialog }, dir) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }) }, join(P, 'shop'))
  for (let i = 0; i < 6 && !(await marked(page).innerText()).includes('选一个目录'); i++) { await page.keyboard.press('ArrowUp'); await sleep(250) }
  out.marked = await marked(page).innerText(); await ctx.shot('01-b-choose'); await page.keyboard.press('Enter'); await settled(ctx, 'shop'); await sleep(800); await ctx.shot('01-c-shop')
  for (const name of ['docs-site', 'returns-admin', 'shop']) { await page.keyboard.press('Meta+o'); await expect(words(page)).toBeFocused(); await page.keyboard.type(join(P, name), { delay: 4 }); await sleep(900); out[name] = await marked(page).innerText(); if (name === 'docs-site') await ctx.shot('01-d-path'); await page.keyboard.press('Enter'); await settled(ctx, name) }
  out.marks = await marks(page); await ctx.shot('01-e-settled'); return out }

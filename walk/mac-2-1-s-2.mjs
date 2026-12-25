// 没画 2：用不了的留着、标灰、写原因，回车不会换过去
import { renameSync } from 'node:fs'
import { join } from 'node:path'
import { P, composer, line, picker, words } from './lib-switch.mjs'
export default async ctx => { const { page, expect, sleep } = ctx; const out = {}
  renameSync(join(P, 'docs-site'), join(P, 'docs-site-moved'))
  await page.keyboard.press('Meta+o'); await expect(words(page)).toBeFocused(); await sleep(2500)
  out.rows = await page.evaluate(() => [...document.querySelectorAll('.omne-place-list [role=option]')].map(e => [e.innerText.replace(/\n/gu, ' '), e.getAttribute('aria-disabled'), getComputedStyle(e).opacity, getComputedStyle(e).color])); await ctx.shot('02-a-gone')
  await page.keyboard.type('docs'); await sleep(900); out.sought = (await picker(page).innerText()).replace(/\n+/gu, ' / '); await page.keyboard.press('Enter'); await sleep(2500); out.after = (await picker(page).count()) ? (await picker(page).innerText()).replace(/\n+/gu, ' / ') : 'closed'; out.line = await line(page).innerText(); await ctx.shot('02-b-enter')
  if (await picker(page).count()) { await page.keyboard.press('Escape'); if (await picker(page).count()) await page.keyboard.press('Escape') }
  renameSync(join(P, 'docs-site-moved'), join(P, 'docs-site')); await composer(page).click(); return out }

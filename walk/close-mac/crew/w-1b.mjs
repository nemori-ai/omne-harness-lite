// crew 1–7：发一句，之后不碰；每次样子变就记下并截图；每 5 秒在源目录跑一次测试
import { P, busy, composer, pickDir, quiet, say, sessionOf, talk, history } from './m.mjs'
import { inTalk, landings, lanes, shopOf, told } from './crew.mjs'
import { tab } from './lib3.mjs'
import ask from './s-mode.mjs'
export const go = async (ctx, name, isAsking) => { const { page, expect, sleep } = ctx; const { git, cart, readme, test } = shopOf(name); const out = { seen: [], tests: [], cards: [] }
  await page.keyboard.press('Meta+n'); await expect(composer(page)).toBeFocused({ timeout: 90_000 }); await sleep(2500); await pickDir(ctx, () => page.keyboard.press('Meta+o'), name); await page.keyboard.press('Enter'); await quiet(ctx, name)
  if (isAsking) { await say(ctx, '这个项目是做什么的？一句话。'); await sleep(2000); while (await busy(page).count() > 0) await sleep(1000); out.mode = (await ask(ctx)).now }
  await say(ctx, '优惠券、运费、税，分三路一起做。'); const t0 = Date.now(), until = t0 + 25 * 60_000; await page.mouse.move(700, 450)
  const open = page.locator('.omne-session-bar').getByRole('button', { name: '展开侧边区' }); if (await open.count()) await open.click(); await tab(page, '文件').click().catch(() => {})
  let idle, was = '', wasCart = cart(), shots = 0, at = 0; const s = () => Math.round((Date.now() - t0) / 1000)
  while (Date.now() < until) {
    const now = JSON.stringify({ lanes: await lanes(page), talk: await inTalk(page), landings: await landings(page) }); const words = now.replace(/\d+\s*(秒|分)/gu, '')
    if (words !== was) { was = words; out.seen.push([s(), JSON.parse(now)]); if (shots++ < 80) await ctx.shot(`${name}-${String(s()).padStart(4, '0')}`) }
    if (cart() !== wasCart) { wasCart = cart(); out.seen.push([s(), `源里 cart.ts：${wasCart.slice(wasCart.indexOf('// 应付')).replace(/\s+/gu, ' ')}`]) }
    if (/<<<<<<<|>>>>>>>/u.test(wasCart)) out.seen.push([s(), '源里有冲突标记！'])
    if (Date.now() - at > 5000) { at = Date.now(); const t = test(); if (out.tests.at(-1)?.[1] !== t) out.tests.push([s(), t]) }
    const card = page.locator('.hitl-session-cards article.hitl-section:not([inert])').first()
    if (await card.count() > 0 && await card.isVisible()) { const text = (await card.innerText()).replace(/\s+/gu, ' ').slice(0, 260); out.cards.push([s(), git('worktree', 'list').trim().split('\n').length - 1, text]); await ctx.shot(`${name}-card-${out.cards.length}`)
      if (!isAsking) { out.stoppedAtCard = true; break }
      const all = page.locator('.hitl-session-cards'), more = card.getByRole('button', { name: '这一类动作' }), pass = card.getByText('本会话放行', { exact: true }), next = all.locator('.hitl-missing').first()
      if (!(await pass.isVisible().catch(() => false))) { await more.click({ timeout: 4000 }).catch(() => {}); await sleep(600) }
      if (await pass.evaluate(e => e.closest('[role=radio]')?.getAttribute('aria-checked')).catch(() => null) !== 'true') await pass.click({ timeout: 4000 }).catch(() => {}); await sleep(500)
      if (await next.count() > 0 && /还差/u.test(await next.innerText().catch(() => ''))) await next.click({ timeout: 4000 }).catch(() => {}); else await all.locator('.hitl-actions button').last().click({ timeout: 4000 }).catch(e => out.cards.push(String(e).slice(0, 120))); await sleep(1500); continue }
    if (await busy(page).count() === 0) { idle ??= Date.now(); if (Date.now() - idle > 60_000) break } else idle = undefined
    await sleep(300) }
  out.took = s(); out.after = { lanes: await lanes(page), landings: await landings(page), told: await told(page) }; await ctx.shot(`${name}-z-done`); out.end = (await talk(page)).slice(-1500); out.status = git('status', '--short'); out.readme = readme(); out.test = test(); out.cart = cart(); out.worktrees = git('worktree', 'list').trim().split('\n').length; out.film = ctx.filmAt(); try { ctx.state.session = await sessionOf(ctx); history(ctx) } catch (e) { out.noHistory = String(e) } return out }
export default ctx => go(ctx, 'shop2', false)

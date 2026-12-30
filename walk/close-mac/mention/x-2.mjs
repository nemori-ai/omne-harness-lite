// 没画：变过；邮箱不弹；命令行 --ref；在看与 ×；压缩之后
import { appendFileSync } from 'node:fs'
import { join } from 'node:path'
import { bubbles, calls, chips, clear, field, groups, history, list, over, state, take, talk, type } from './m.mjs'
import { SHOP } from './w.mjs'
const told = (h, words) => h.slice(h.lastIndexOf(words), h.lastIndexOf(words) + 600)
export default async ctx => { const { page, sleep } = ctx; const out = {}; const p = page
  await clear(ctx); await type(ctx, 'user@example.com'); await sleep(900); out.mail = [await list(p).count(), await chips(p).count()]; await clear(ctx)
  await take(ctx, '记着 @price', 'price.ts'); appendFileSync(join(SHOP, 'src/price.ts'), '// 又改了一行\n'); await p.keyboard.type('一句话说它管什么'); await sleep(300); await p.keyboard.press('Enter'); await sleep(1500); await over(ctx, 4); out.changed = told(history(ctx), '一句话说它管什么')
  out.looking = await p.locator('.omne-looking').innerText().catch(() => 'none'); const x = p.getByRole('button', { name: /^这次不带/u }); if (await x.count()) { await x.click(); await field(p).click(); await p.keyboard.type('这句不带在看的，答「好」就行'); await p.keyboard.press('Enter'); await sleep(1500); await over(ctx, 4); out.without = told(history(ctx), '这句不带在看的') ; out.back = await p.locator('.omne-looking').innerText().catch(() => 'none') }
  const cli = ctx.d.omne(['send-input', '--session', ctx.state.session, '--text', '命令行指的这两行做什么，一句话', '--ref', `${join(SHOP, 'src/cart.ts')}:8-9`]); out.cli = [cli.status, cli.stderr?.slice(0, 200)]; await sleep(2500); await over(ctx, 4); out.cliTold = told(history(ctx), '命令行指的这两行'); out.cliSaid = await bubbles(p).last().innerHTML().then(t => t.slice(0, 500)); await ctx.shot('x2-cli')
  await field(p).click(); await p.keyboard.type('/compact'); await sleep(800); await p.keyboard.press('Escape'); await p.keyboard.press('Enter'); await sleep(6000); await ctx.shot('x2-compact'); await p.keyboard.type('就是刚才命令行指的那个文件，路径是什么？只答路径，不要用工具。', { delay: 20 }); await p.keyboard.press('Enter'); await sleep(2000); await over(ctx, 5); out.afterCompact = (await talk(p)).slice(-500); return out }

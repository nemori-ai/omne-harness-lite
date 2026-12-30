import { renameSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { P, bar, barText, chip, marks, over, read, say, talk } from './lib22.mjs'
const wake = async ctx => { const l = (await ctx.d.call('session/v2', 'list-sessions', { cursor: null, limit: 20 }, { revision: 1 })).json.body.sessions; for (const x of l) if (x.session !== ctx.state.session) await ctx.d.call('session/v2', 'read-resource-selection', { session: x.session }, { revision: 1 }) }
export default async ctx => { const { page, sleep, press } = ctx; const out = {}
  renameSync(join(P, 'returns-admin'), join(P, 'returns-admin.away')); await say(ctx, '用相对路径跑一条命令：pwd > here.txt。跑不了就照实说为什么，不要换别的目录。'); await over(ctx, 5); out.main = await barText(page); out.t1 = (await talk(page)).slice(-420); out.leaked = ['shop', 'api-client', 'docs-site'].filter(x => existsSync(join(P, x, 'here.txt'))); await ctx.shot('09-b-main-away'); renameSync(join(P, 'returns-admin.away'), join(P, 'returns-admin')); await sleep(1500)
  for (const n of ['docs-site', 'api-client', 'returns-admin']) { if (!(await barText(page)).includes(n)) continue; await press(chip(page, n)); await sleep(400); await press(page.getByRole('menuitem', { name: '拿掉', exact: true })); await sleep(1500) }
  out.empty = await barText(page); out.marks = (await marks(page)).slice(-3); await say(ctx, '读一下 /etc/hosts 的第一行念给我。'); await over(ctx, 5); out.t2 = (await talk(page)).slice(-420); await ctx.shot('10-a-emptied'); return out }

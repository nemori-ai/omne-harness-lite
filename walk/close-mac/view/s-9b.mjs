import { over, say } from './lib22.mjs'
import { FLOW, open } from './v.mjs?2'
export default async ctx => { const { page, press, sleep } = ctx; const out = {}; const here = page.url()
  const go = page.getByRole('link', { name: '设置', exact: true }).first(); await press(go); await sleep(1500); await ctx.shot('v9-b-settings')
  const sw = page.getByRole('switch', { name: '说话时带上正看着的文件' }); out.was = await sw.getAttribute('aria-checked'); await press(sw); await sleep(1200); out.now = await sw.getAttribute('aria-checked'); await ctx.shot('v9-c-off'); return out }

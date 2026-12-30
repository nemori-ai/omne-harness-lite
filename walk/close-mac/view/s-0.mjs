import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
export default async ctx => { const { page, press, d, expect } = ctx
  const pw = randomBytes(12).toString('base64url'); writeFileSync(d.file('person.credential'), `${pw}\n`, { mode: 0o600 }); const name = `walk-${randomBytes(3).toString('hex')}`; ctx.state.person = name
  await press(page.getByRole('button', { name: '第一次使用' }))
  await page.locator('input[name=loginIdentifier]').fill(name); await page.locator('input[name=credential]').fill(pw)
  await ctx.shot('00-a-sign-up')
  await press(page.getByRole('button', { name: '注册并登录' })); await expect(page.getByRole('button', { name: '新建会话' })).toBeEnabled({ timeout: 60_000 })
  // who the app and the server of this walk are
  const pids = spawnSync('pgrep', ['-f', '^$TREES/ws-aware/apps/desktop/out/'], { encoding: 'utf8' }).stdout.trim().split('\n')
  const net = pids.flatMap(p => spawnSync('lsof', ['-nP', '-a', '-p', p, '-iTCP', '-sTCP:ESTABLISHED', '-Fn'], { encoding: 'utf8' }).stdout.split('\n').filter(l => l.startsWith('n') && l.includes('->')).map(l => l.slice(1)))
  const login = d.run(d.cliBin(), ['login', '--login-identifier', name], d.file('person.credential'))
  const at = JSON.parse(d.read('omne-home/login.json')); ctx.say(`登录 ${login.status}，命令行指到 ${at.server}，应用连到 ${[...new Set(net.map(n => n.split(' -> ')[1]))]}，线 ${ctx.wire.origin} -> ${d.origin()} 进程 ${d.listener()}`)
  if (at.server !== d.origin() || net.some(n => n.includes(':8787'))) throw new Error('not my instance')
  await ctx.sleep(1500); await ctx.shot('00-b-first-look')
  return page.evaluate(() => [...document.querySelectorAll('button,a,[role=link]')].map(b => b.getAttribute('aria-label') ?? b.textContent).join(' | '))
}

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { P } from './m.mjs'
export const side = p => p.locator('.omne-session-side')
export const lanes = p => side(p).locator('.omne-lane-name').evaluateAll(all => all.map(n => n.closest('li,[role=listitem]')?.innerText.replace(/\s+/gu, ' ').slice(0, 220)))
export const inTalk = p => p.locator('.workspace-crew-line').allInnerTexts().then(t => t.map(x => x.replace(/\s+/gu, ' ')))
export const landings = p => side(p).locator('.workspace-landing').allInnerTexts().then(t => t.map(x => x.replace(/\s+/gu, ' ')))
export const landing = (p, name) => side(p).locator('.workspace-landing').filter({ has: p.locator('strong', { hasText: name }) })
export const told = p => p.locator('.omne-marker').filter({ hasText: 'agent 感知到' }).allInnerTexts().then(t => t.map(x => x.replace(/\s+/gu, ' ')))
export const shopOf = name => { const S = join(P, name); return { S, git: (...a) => execFileSync('git', ['-C', S, ...a], { encoding: 'utf8' }), cart: () => readFileSync(join(S, 'src/cart.ts'), 'utf8'), readme: () => readFileSync(join(S, 'README.md'), 'utf8').includes('人还没提交的一行'),
  test: () => { try { return execFileSync('npm', ['test', '--silent'], { cwd: S, encoding: 'utf8', timeout: 60_000 }).split('\n').filter(l => /^. (tests|pass|fail) /u.test(l)).join(' ') } catch (e) { return `红 ${String(e.stdout).split('\n').filter(l => /^not ok|^✖|^. (tests|pass|fail) /u.test(l.trim())).join(' ').slice(0, 400)}` } } } }

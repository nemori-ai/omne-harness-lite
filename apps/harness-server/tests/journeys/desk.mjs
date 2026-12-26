// The real desktop app (the unpackaged test profile of this tree) against the server of a run.
import { spawnSync } from 'node:child_process'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { TREE } from './lib.mjs'
import { saveSound, tapeSound } from './sound.mjs'

const playwright = await import(join(TREE, 'apps/desktop/node_modules/@playwright/test/index.mjs'))
const launchKit = await import(join(TREE, 'apps/desktop/scripts/launch.ts'))
const { closeApplication } = await import(join(TREE, 'apps/desktop/e2e/close.ts'))
export const { expect } = playwright

/** Launches the app on the run's server with user data of the run; `name` separates profiles of one run. */
export async function openDesk(d, name = 'desk', extraEnv = {}) {
  const userDataDir = join(d.dir, `user-data-${name}`)
  mkdirSync(userDataDir, { recursive: true })
  const made = launchKit.launchSpec('unpackaged', 'test', { userDataDir })
  await launchKit.checkLaunchInputs(made)
  // L_DESKTOP_APP: a copy of dist/test the runner made at this head, out of reach of a turbo cache restore.
  const copy = process.env.L_DESKTOP_APP
  const spec = copy === undefined ? made : { ...made, args: [copy, ...made.args.slice(1)] }
  // L_FILM: a directory to record the window into, for a journey whose point is how it moves over time.
  const film = process.env.L_FILM
  const app = await playwright._electron.launch({
    executablePath: spec.command,
    args: spec.args,
    cwd: spec.cwd,
    env: launchKit.launchEnvironment(process.env, { OMNE_SERVER: d.origin(), ...extraEnv }),
    chromiumSandbox: !spec.args.includes('--no-sandbox'),
    ...(film === undefined
      ? {}
      : { recordVideo: { dir: film, size: { width: 1280, height: 860 } } }),
  })
  const launcher = app.process()
  const main = await app.evaluate(() => ({ pid: process.pid }))
  // The app opens its page and a small widget window: the page is the one a person works in.
  await app.firstWindow()
  let page
  for (let turn = 0; turn < 120 && page === undefined; turn += 1) {
    page = app.windows().find(each => /\/app\/(index\.html)?(#.*)?$/u.test(each.url()))
    if (page === undefined) await new Promise(done => setTimeout(done, 500))
  }
  if (page === undefined) throw new Error(`no page window: ${app.windows().map(w => w.url())}`)
  const errors = []
  page.on('pageerror', failure => errors.push(String(failure)))
  // A film has the sound of the call on it: the page tapes it, and the tracks are written beside the picture
  // before the app closes, whichever way a journey closes it. It ends where the window was, held long enough to read.
  let kept = film === undefined
  const keep = async () => {
    if (kept) return
    kept = true
    await page.waitForTimeout(4000).catch(() => undefined)
    await saveSound(page, film).catch(() => undefined)
  }
  if (film !== undefined) {
    await tapeSound(page)
    const leave = app.close.bind(app)
    app.close = async () => {
      await keep()
      return leave()
    }
  }
  let shots = 0
  return {
    app,
    page,
    pid: main.pid,
    errors,
    async shot(label) {
      shots += 1
      const path = d.file(join('shots', `${name}-${String(shots).padStart(2, '0')}-${label}.png`))
      await page.screenshot({ path })
      d.record(`  - 截图 \`${path}\``)
      return path
    },
    userDataDir,
    /** A second start on the same user data: it hands its command line to the running app and leaves. */
    second(args) {
      const done = spawnSync(spec.command, [...spec.args, ...args], {
        cwd: spec.cwd,
        env: launchKit.launchEnvironment(process.env),
        timeout: 60_000,
      })
      return done.status
    },
    close: async () => {
      await keep()
      return closeApplication(app, launcher, main, () =>
        d.step(`桌面进程 ${String(main.pid)} 的退出没有确认`),
      )
    },
  }
}

/** The person signs in with the name and credential of the run. */
export async function signIn(d, page) {
  const form = page.locator('input[name=loginIdentifier]')
  const ready = page.getByRole('button', { name: '新建会话' })
  await expect(form.or(ready).first()).toBeVisible({ timeout: 30_000 })
  // A profile of the run that signed in before is still signed in.
  if (!(await form.isVisible())) return 'remembered'
  await page.locator('input[name=loginIdentifier]').fill('journey')
  await page.locator('input[name=credential]').fill(d.read('person.credential').trim())
  await page.getByRole('button', { name: '登录', exact: true }).last().click()
  await expect(page.getByRole('button', { name: '新建会话' })).toBeEnabled({ timeout: 30_000 })
}

/** Sends one message in the open session and waits for the turn to end: the send button is back. */
export async function sayAndWait(page, text, timeout = 300_000) {
  const before = await page.locator('.omne-message[data-role=assistant]').count()
  await page.getByRole('combobox', { name: '输入消息' }).fill(text)
  await page.getByRole('combobox', { name: '输入消息' }).press('Enter')
  await expect
    .poll(() => page.locator('.omne-message[data-role=assistant]').count(), { timeout })
    .toBeGreaterThan(before)
  return page.locator('.omne-message[data-role=assistant]').last().innerText()
}

// @module-tag slow
// A build that is put in another directory: the storage process reads its materials from the file of the build, the worker computes
// them where they now are, and the two agree; a session is made and answered.
import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import {
  constants,
  cpSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { freePort, killTree, runOmne, serverBin } from '../r9/support.ts'
import { prepareKeychain } from '../support/temp-keychain.ts'

const checkout = dirname(dirname(dirname(dirname(serverBin))))
const root = realpathSync(mkdtempSync(join('/tmp', 'moved-install-')))
const moved = join(root, 'elsewhere')
const app = join(moved, 'apps', 'harness-server')
const started: ChildProcess[] = []

beforeAll(() => {
  prepareKeychain(root)
  const copied = { recursive: true, verbatimSymlinks: true, mode: constants.COPYFILE_FICLONE }
  for (const each of ['packages', join('apps', 'harness-server')])
    cpSync(join(checkout, each), join(moved, each), {
      ...copied,
      filter: from => !/\/(?:tests|src)$/u.test(from),
    })
  symlinkSync(join(checkout, 'node_modules'), join(moved, 'node_modules'))
}, 300_000)
afterAll(() => {
  for (const child of started) killTree(child)
  rmSync(root, { recursive: true, force: true })
}, 120_000)

it('the materials of the build are those the moved code computes', () => {
  const file = pathToFileURL(join(app, 'dist', 'rows', 'storage', 'material-file.js')).href
  const script = `const m = await import(${JSON.stringify(file)}); await m.checkMaterialFile()
    const all = await m.builtStorageCatalog()
    console.log(new Set([...all.participants, ...all.migrations, ...all.readHandlers].map(each => each.moduleUrl.startsWith(${JSON.stringify(pathToFileURL(moved).href)}))))`
  const out = execFileSync(process.execPath, ['--input-type=module', '-e', script], {
    encoding: 'utf8',
  })
  expect(out).toBe('Set(1) { true }\n')
})

it('a server started from there makes a session and answers in it', async () => {
  const home = join(root, 'home')
  const workspace = join(root, 'workspace')
  mkdirSync(workspace)
  const script = join(root, 'script.json')
  writeFileSync(script, JSON.stringify({ steps: [{ when: { has: ['在吗'] }, say: '在。' }] }))
  const lab = (args: readonly string[], input?: string) => {
    const child = spawn(process.execPath, [join(app, 'dist', 'lab', 'bin.js'), ...args], {
      cwd: root,
      env: {
        PATH: process.env['PATH'] ?? '',
        HOME: root,
        USERPROFILE: root,
        OMNE_SERVER_HOME: home,
        NO_COLOR: '1',
      },
      stdio: ['pipe', 'pipe', 'pipe'],
    })
    started.push(child)
    let text = ''
    for (const stream of [child.stdout, child.stderr])
      stream.setEncoding('utf8').on('data', (chunk: string) => (text += chunk))
    child.stdin.on('error', () => {})
    if (input !== undefined) child.stdin.end(input)
    return {
      ended: new Promise<number | null>(done => child.on('close', done)),
      said: () => text,
    }
  }
  const until = async (holds: () => boolean | Promise<boolean>, told: () => string) => {
    for (
      const end = Date.now() + 90_000;
      Date.now() < end;
      await new Promise(d => setTimeout(d, 200))
    )
      if (await holds()) return
    throw new Error(`timed out: ${told()}`)
  }
  const port = await freePort()
  const key = ['sk', 'or', 'v1', 'sentinel', randomBytes(12).toString('hex')].join('-')
  const setup = lab(['setup', '--port', String(port), '--workspace', workspace], `${key}\n`)
  expect(await setup.ended, setup.said()).toBe(0)
  const server = lab(['serve', '--stop-on-stdin-close', '--model-script', script])
  await until(() => /"kind":"startup-result".*"accepting":true/u.test(server.said()), server.said)
  const credential = `pw-${randomBytes(8).toString('hex')}`
  const omne = (args: readonly string[]) =>
    runOmne({
      args,
      home: join(root, 'omne'),
      server: `http://127.0.0.1:${String(port)}`,
      cwd: root,
      credential,
    })
  for (const step of ['register', 'login'])
    expect((await omne([step, '--login-identifier', 'mover'])).status).toBe(0)
  const created = await omne(['create-session', '--definition', 'coding'])
  const session = (created.result?.['body'] as { session?: string } | undefined)?.session
  if (session === undefined) throw new Error(created.stdout + created.stderr + server.said())
  expect((await omne(['send-input', '--session', session, '--text', '在吗'])).status).toBe(0)
  await until(
    async () =>
      /run\.terminal: .* ended: completed/u.test(
        (await omne(['read-history', '--session', session])).stdout,
      ),
    server.said,
  )
}, 240_000)

// @module-tag slow
// HS-91：同一个去处，命令自己去连与由参数点名，答复相同；只有仍要人决定的那一格不同。真的起沙箱，只在 macOS 上跑。
import { readFileSync, readdirSync } from 'node:fs'
import http from 'node:http'
import net, { type AddressInfo } from 'node:net'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { SHELL, faceOf } from '../../governance/tenant-settings-support.ts'
import { loginAccess } from '../../model/public-stream-support.ts'
import {
  onReleaseTree,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import {
  answerCard,
  endedRuns,
  pendingCard,
  sendInput,
} from '../authorization/release-flow-support.ts'

/** Says what one Shell call is given, word for word. */
const shellAsTold = toolCallsByRequest(asked => {
  const words = asked.last?.from === 'person' ? asked.last.text : ''
  if (!words.startsWith('call ')) return []
  const { id, ...params } = JSON.parse(words.slice(5)) as { id: string }
  const call = JSON.stringify({ command: 'execute', intent: 'test call', params })
  return [{ id: `call_${id}`, tool: 'Shell', arguments: call }]
})

const listen = (server: net.Server) =>
  new Promise<number>(settle =>
    server.listen(0, '127.0.0.1', () => settle((server.address() as AddressInfo).port)),
  )
/** Every name leads to one web server, by the proxy this computer is said to go out by. */
async function openOutside() {
  const web = http.createServer((asked, answer) => answer.end(`hello from ${asked.headers.host}\n`))
  const port = await listen(web)
  const above = net.createServer(client => {
    client.on('error', () => undefined)
    client.once('data', () => {
      const up = net.connect(port, '127.0.0.1', () => {
        client.write('HTTP/1.1 200 OK\r\n\r\n')
        client.pipe(up).pipe(client)
      })
      up.on('error', () => client.destroy())
      client.on('close', () => up.destroy())
    })
  })
  return {
    upstream: { host: '127.0.0.1', port: await listen(above), bypass: [] },
    close: () => void [web, above].forEach(server => server.close()),
  }
}

type Said = 'connected' | 'shut' | 'card'
let calls = 0
/** What becomes of a call that goes for this destination, said by the call itself or left to its command. */
async function goes(
  tree: ReleaseTree,
  host: string,
  way: 'named' | 'by itself',
  session?: string,
): Promise<Said> {
  const id = `c${(calls += 1)}`
  const to = `${host}:443`
  const script = `curl -s -m 8 http://${to}/ || echo "no way"`
  const words = `call ${JSON.stringify({ id, script, ...(way === 'named' && { outside: to }) })}`
  const before = session === undefined ? 0 : await endedNow(tree, session)
  const at = session ?? (await tree.startSession(words))
  if (session !== undefined) await sendInput(tree, at, words)
  for (;;) {
    const cards = await tree.cards({ sessionRef: at, states: ['pending'] })
    if (cards.length > 0) return 'card'
    if ((await endedNow(tree, at)) > before) break
    await new Promise(settle => setTimeout(settle, 100))
  }
  const told = toolResults(await endedRuns(tree, at, before + 1)).at(-1) ?? ''
  return told.includes(`hello from ${host}`) ? 'connected' : 'shut'
}
async function endedNow(tree: ReleaseTree, session: string): Promise<number> {
  const { historyOf } = await import('../../support/release-tree.ts')
  const entries = await historyOf(tree, session)
  return entries.filter(entry => entry.kind === 'run.terminal').length
}

async function pickFor(
  tree: ReleaseTree,
  target: string | undefined,
  pick: 'auto' | 'deny' | 'ask',
) {
  const face = faceOf(tree)
  const { principal, tenant } = await loginAccess(tree)
  const item = { principal, tenant, owner: SHELL, item: 'network' }
  const before = await face.describe(item)
  if (before.kind !== 'described') throw new Error(JSON.stringify(before))
  const written = await face.set({
    ...item,
    operation: `pick-${pick}-${target ?? 'all'}`,
    expectedRevision: before.item.revision,
    value: { kind: 'permission', pick, ...(target === undefined ? {} : { target }) },
  })
  expect(written).toMatchObject({ kind: 'written' })
}

describe(
  'where a command connects is judged as a call that names it',
  { skip: process.platform !== 'darwin' },
  () => {
    let outside: Awaited<ReturnType<typeof openOutside>>
    beforeAll(async () => {
      outside = await openOutside()
    })
    afterAll(() => outside.close())
    const options = (permission: string) => ({
      script: shellAsTold,
      permission,
      rowConfigAt: (stateRoot: string) => ({
        'execution-sandbox': {
          own: { roots: [stateRoot], shown: [], worked: [join(stateRoot, 'workspace')] },
          stateDirectory: `${stateRoot}-sandbox/host`,
          cacheDirectory: `${stateRoot}-sandbox/cache`,
          connectionsDirectory: `${stateRoot}-sandbox/connections`,
          upstream: outside.upstream,
        },
      }),
    })

    it.each([
      ['auto_permission', 'card'],
      ['never', 'shut'],
      ['bypass-permissions', 'connected'],
    ] as const)(
      'in a session that runs %s',
      { timeout: 240_000 },
      async (permission, undecided) => {
        const exit = await onReleaseTree(options(permission), async tree => {
          await pickFor(tree, 'let.example:443', 'auto')
          await pickFor(tree, 'kept.example:443', 'deny')
          const both = async (host: string) => ({
            named: await goes(tree, host, 'named'),
            itself: await goes(tree, host, 'by itself'),
          })
          const [known, let_, kept, fresh] = await Promise.all(
            ['registry.npmjs.org', 'let.example', 'kept.example', 'fresh.example'].map(both),
          )
          expect(known).toEqual({ named: 'connected', itself: 'connected' })
          expect(let_).toEqual({ named: 'connected', itself: 'connected' })
          expect(kept).toEqual({ named: 'shut', itself: 'shut' })
          expect(fresh).toEqual({
            named: undecided,
            itself: undecided === 'card' ? 'shut' : undecided,
          })
        })
        expect(exit).toBe(0)
      },
    )

    it(
      'and what a person let through for the session or for good is let through either way',
      { timeout: 240_000 },
      async () => {
        const exit = await onReleaseTree(options('auto_permission'), async tree => {
          const words = (id: string) =>
            `call ${JSON.stringify({ id, script: 'curl -s -m 8 http://one.example:443/', outside: 'one.example:443' })}`
          const session = await tree.startSession(words('first'))
          const card = await pendingCard(tree, session, 'the destination')
          expect(card.question).toMatchObject({ kind: 'release', gateTitle: '连外面的去处' })
          await answerCard(tree, card, ['--option', 'allow-session'], 'reply-first')
          const first = await endedRuns(tree, session, 1)
          expect(toolResults(first).join('\n')).toContain('hello from one.example')
          expect(await goes(tree, 'one.example', 'by itself', session)).toBe('connected')
          expect(await goes(tree, 'one.example', 'by itself')).toBe('shut')
          await pickFor(tree, undefined, 'auto')
          expect(await goes(tree, 'one.example', 'by itself')).toBe('connected')
          const directory = `${dirname(tree.storageRoot)}-sandbox/connections`
          const lines = readdirSync(directory).flatMap(name =>
            readFileSync(join(directory, name), 'utf8')
              .trimEnd()
              .split('\n')
              .map(line => JSON.parse(line) as { kind: string; to: string; because?: string }),
          )
          expect(
            lines.filter(({ kind }) => kind === 'opening').map(({ because }) => because),
          ).toEqual([
            'the call named it and was let through',
            'let through for this session',
            'the settings let this tool connect there',
          ])
          expect(lines.some(({ kind }) => kind === 'refused')).toBe(true)
        })
        expect(exit).toBe(0)
      },
    )
  },
)

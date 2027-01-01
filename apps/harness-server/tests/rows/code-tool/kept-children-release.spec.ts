// @module-tag slow
// Starts the release tree, runs programs that call tools, and reads what a person still finds of those calls in the
// history once Tool keeps no record of them; and what the model was sent, which holds none of it (TL-103).
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, expect, it } from 'vitest'
import {
  coverablePrefix,
  decodeCompactionOutcome,
  type CompactionInput,
  type CompactionRequest,
} from '@omne-harness/agent-contract'
import { succeed } from '@omne-harness/operation-result'
import { unpackText } from '@omne-harness/sql-contract/worker'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallReferences,
  toolCallsByRequest,
  toolResults,
  type Entry,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { childrenOf } from './background-support.ts'
import { digestOf, noisePng } from '../media-access/support.ts'
import { IMAGE_MODEL, turnOn } from '../models/support.ts'

const PICTURE = noisePng(6, 4)
const BLOCK = 'omne.call-children'
// A path no text of the program, of its result or of a file spells: only the call itself had it.
const SPELLED_NOWHERE = 'computed-by-the-program.txt'
const COMPUTED = JSON.stringify(SPELLED_NOWHERE.split('-'))
const SPELLED = `${'./'.repeat(57)}a.txt`
// What a program reads from a file and gives to a command: neither the model nor the person has seen it.
const SECRET = 'sk-made-up-4f1c0e6b7a9d'

const SIGN_IN = [
  'const key = (await Files.read({ path: "service.env" })).text.trim().split("=")[1]',
  'await Shell.execute({ script: "test -n " + key + " && echo signed in" })',
].join('\n')
const PROGRAMS: Readonly<Record<string, string>> = {
  three: [
    `await Files.read({ path: ${COMPUTED}.join("-") })`,
    'try { await Files.read({ path: "missing.txt" }) } catch {}',
    `const made = await Models.generate({ model: ${JSON.stringify(IMAGE_MODEL)}, parameters: { prompt: "a boat", quality: "low" } })`,
    'return made.products[0].ref.digest',
  ].join('\n'),
  one: `await Files.read({ path: ${COMPUTED}.join("-") })\nreturn "read it"`,
  many: [
    `const path = ${JSON.stringify(SPELLED)}`,
    'for (let at = 0; at < 200; at += 1) await Files.read({ path })',
    'return "x".repeat(60000)',
  ].join('\n'),
  returns: `${SIGN_IN}\nreturn "signed in"`,
  throws: `${SIGN_IN}\nthrow new Error("gave up")`,
  hangs: `${SIGN_IN}\nawait Shell.execute({ script: "sleep 120" })`,
}

/** Runs a program by its label, in the background when told to; keeps every request it was sent. */
function modelOf(seen: Asked[]): GatewayScript {
  const agent = toolCallsByRequest(({ last }) => {
    if (last?.from !== 'person') return []
    const [, label = '', how = ''] = /start: (\w+)(?: by (\w+))?/.exec(last.text) ?? []
    const code = PROGRAMS[label]
    if (code === undefined) return []
    const given = { command: 'execute', intent: 'test call', code }
    const args = how === 'background' ? { ...given, run_in_background: true } : given
    return [{ id: `call_${label}`, tool: 'Code', arguments: JSON.stringify(args) }]
  })
  return request => {
    if (request.posted?.['prompt'] === 'a boat') {
      const done = {
        type: 'image_generation.completed',
        b64_json: Buffer.from(PICTURE).toString('base64'),
        media_type: 'image/png',
        usage: { prompt_tokens: 12, completion_tokens: 272, cost: 0.011 },
      }
      const body = `data: ${JSON.stringify(done)}\n\ndata: [DONE]\n\n`
      return { status: 200, contentType: 'text/event-stream', body }
    }
    seen.push(request.asked)
    return agent(request)
  }
}

/** Sums up all it may, and keeps what it was given to sum up. */
const summingUp = (given: CompactionInput[]) => ({
  binding: {
    authority: 'release/rules',
    adoption: { owner: 'release-test', name: 'rules', revision: '1', digest: 'rules/1' },
  },
  inject: [],
  executor: () => ({
    async advance(_named: CompactionRequest, input: CompactionInput, derivation: unknown) {
      given.push(input)
      const { history, outputMessageId: id } = input
      const visibility = { toModel: true, toHuman: true }
      const message = {
        role: 'compaction',
        id,
        blocks: [{ kind: 'text', id: 'summary', text: 'summed up', visibility }],
        covers: { from: history.origin, to: coverablePrefix(history).at(-1) },
        retained: [...history.protected],
        derivation,
      }
      const judged = decodeCompactionOutcome(JSON.stringify({ kind: 'completed', message }))
      if ('failure' in judged || judged.ok.kind !== 'completed')
        throw new Error(JSON.stringify(judged))
      return succeed({
        phase: 'terminal' as const,
        physical: 'settled' as const,
        outcome: judged.ok,
      })
    },
    cancel: async () => succeed('settled' as const),
  }),
})

function seed(tree: ReleaseTree): void {
  const directory = join(dirname(tree.storageRoot), 'workspace')
  mkdirSync(directory, { recursive: true })
  for (const name of ['a.txt', SPELLED_NOWHERE]) writeFileSync(join(directory, name), 'hello world')
  writeFileSync(join(directory, 'service.env'), `SERVICE_KEY=${SECRET}\n`)
}

const ended = (tree: ReleaseTree, session: string, runs: number) =>
  pollUntil(
    `run ${String(runs)} to end`,
    () => historyOf(tree, session),
    seen => seen.filter(entry => entry.kind === 'run.terminal').length >= runs,
  )
async function send(tree: ReleaseTree, session: string, text: string): Promise<void> {
  const sent = await tree.cli(['send-input', '--session', session, '--text', text])
  expect(sent.status, sent.stderr).toBe(0)
}

async function cancelRun(tree: ReleaseTree, session: string): Promise<void> {
  const started = (await historyOf(tree, session)).find(({ kind }) => kind === 'run.started')
  const run = (started?.payload as { run?: string } | undefined)?.run ?? ''
  const cancelled = await tree.cli(['cancel-run', '--session', session, '--run', run])
  expect(cancelled.status, cancelled.stderr).toBe(0)
}

type Block = Readonly<{ id: string; text: string; visibility: unknown }>
type Kept = Readonly<{
  calls: readonly Readonly<{
    ordinal: number
    tool: string
    command: string | null
    preview: string | null
    state: string
    media?: readonly Readonly<{ kind: string; ref: { digest: string } }>[]
  }>[]
  more: number
}>
/** The blocks for a person that hold the calls of a program, with what each holds. */
const keptIn = (entries: readonly Entry[], kind = 'message.tool') =>
  entries
    .filter(entry => entry.kind === kind)
    .flatMap(entry => (entry.payload as { message: { blocks: readonly Block[] } }).message.blocks)
    .filter(block => block.id === BLOCK)
    .map(block => ({ block, ...(JSON.parse(block.text) as Kept) }))

async function askChildren(tree: ReleaseTree, reference: string): Promise<string> {
  const url = `http://127.0.0.1:${String(tree.port)}/api/tool/v1/list-call-children`
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${savedLoginProof(tree.home)}`,
      'omne-message-id': `m-${Math.random().toString(36).slice(2)}`,
      'omne-contract-revision': '3',
    },
    body: JSON.stringify({ tenant: savedTenant(tree.home), reference, cursor: null }),
  })
  return ((await response.json()) as { outcome: string }).outcome
}

const textOfCell = (cell: unknown): string => {
  if (!(cell instanceof Uint8Array)) return String(cell)
  try {
    return unpackText(cell)
  } catch {
    return Buffer.from(cell).toString('latin1')
  }
}
/** Every table that holds a text in a row of it, whatever the row is kept as. */
function tablesHolding(root: string, text: string): string[] {
  const files = readdirSync(root, { withFileTypes: true, recursive: true })
    .filter(entry => entry.isFile() && /\.(?:db|sqlite)$/u.test(entry.name))
    .map(entry => join(entry.parentPath, entry.name))
  expect(files.length).toBeGreaterThan(0)
  return files.flatMap(file => {
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all()
      return tables
        .map(({ name }) => String(name))
        .filter(name => {
          const rows = db.prepare(`SELECT * FROM "${name}"`)
          rows.setReadBigInts(true)
          return rows.all().some(row => Object.values(row).some(v => textOfCell(v).includes(text)))
        })
    } finally {
      db.close()
    }
  })
}

const expectNoneSent = (seen: readonly Asked[]) => {
  expect(seen.length).toBeGreaterThan(0)
  for (const words of [BLOCK, SPELLED_NOWHERE])
    expect(seen.filter(asked => asked.carries(words))).toEqual([])
}

describe('TL-103 the calls of a program, once Tool keeps no record of them', () => {
  it('a person still reads them in the history with their images, their accounts are told, and no request to the model holds them', async () => {
    const seen: Asked[] = []
    const summedUp: CompactionInput[] = []
    const exit = await onReleaseTree(
      {
        script: modelOf(seen),
        permission: 'bypass-permissions',
        unacknowledgedResults: 8,
        compactionProvider: summingUp(summedUp),
      },
      async tree => {
        seed(tree)
        await turnOn(tree, tenantOf(savedTenant(tree.home)))
        const session = await tree.startSession('start: three')
        const first = await ended(tree, session, 1)
        expect(toolResults(first).join('\n')).toContain('calls: 2 completed, 1 failed')
        const [reference = ''] = toolCallReferences(tree.storageRoot, 'Code')
        await pollUntil(
          'the record of the call to be swept',
          () => askChildren(tree, reference),
          outcome => outcome === 'denied',
        )
        const [kept, ...others] = keptIn(await historyOf(tree, session))
        expect(others).toEqual([])
        expect(kept?.block.visibility).toEqual({ toHuman: true, toModel: false })
        expect(kept).toMatchObject({
          more: 0,
          calls: [
            { ordinal: 1, tool: 'Files', command: 'read', preview: null },
            {
              ordinal: 2,
              tool: 'Files',
              command: 'read',
              preview: 'missing.txt',
              state: 'failed',
            },
            { ordinal: 3, tool: 'Models', command: 'generate', state: 'completed' },
          ],
        })
        expect(kept?.calls[0]?.state).toBe('completed')
        expect(kept?.calls[2]?.media).toMatchObject([
          { kind: 'image', ref: { digest: digestOf(PICTURE) } },
        ])
        const read = await tree.cli(['read-session-diagnostics', '--session', session, '--json'])
        expect(read.status, read.stderr).toBe(0)
        const { body } = JSON.parse(read.stdout) as {
          body: { runs: { toolCalls: { account: unknown; state: unknown }[] }[] }
        }
        const [call] = body.runs.flatMap(run => run.toolCalls)
        expect(call?.state).toEqual({ kind: 'unknown', reason: 'not-recorded' })
        expect(call?.account).toMatchObject({ duration: expect.anything() })
        // The history is sent again with the next words, and once more to be summed up.
        await send(tree, session, 'and now?')
        await ended(tree, session, 2)
        await send(tree, session, '/compact')
        await ended(tree, session, 3)
        expect(summedUp).toHaveLength(1)
        const given = JSON.stringify(summedUp)
        expect(given).toContain('calls: 2 completed, 1 failed')
        for (const words of [BLOCK, SPELLED_NOWHERE]) expect(given).not.toContain(words)
        await send(tree, session, 'and then?')
        await ended(tree, session, 4)
        expectNoneSent(seen)
        expect(seen.some(one => one.carries('calls: 2 completed, 1 failed'))).toBe(true)
      },
    )
    expect(exit).toBe(0)
  }, 420_000)

  it('the same of a program that ended in the background: its outcome brings them', async () => {
    const seen: Asked[] = []
    const exit = await onReleaseTree(
      {
        script: modelOf(seen),
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
      },
      async tree => {
        seed(tree)
        const behind = await tree.startSession('start: one by background')
        const told = await pollUntil(
          'the outcome of the program in the background',
          () => historyOf(tree, behind),
          entries => keptIn(entries, 'message.system_reminder').length > 0,
        )
        const [outcome] = keptIn(told, 'message.system_reminder')
        expect(outcome?.calls).toMatchObject([{ preview: null, state: 'completed' }])
        expect(keptIn(told)).toEqual([])
        await pollUntil(
          'the model to be told of the outcome',
          async () => seen.some(asked => asked.carries('done Code execute')),
          Boolean,
        )
        expectNoneSent(seen)
      },
    )
    expect(exit).toBe(0)
  }, 300_000)

  it.each(['returns', 'throws', 'hangs'])(
    'TL-105 what a program that %s read from a file and gave to a command is nowhere once the records are swept',
    async how => {
      const seen: Asked[] = []
      const exit = await onReleaseTree(
        { script: modelOf(seen), permission: 'bypass-permissions' },
        async tree => {
          seed(tree)
          const session = await tree.startSession(`start: ${how}`)
          const [reference = ''] = await pollUntil(
            'the call of Code',
            async () => toolCallReferences(tree.storageRoot, 'Code'),
            found => found.length === 1,
          )
          if (how === 'hangs') {
            await pollUntil(
              'the last command to run',
              () => childrenOf(tree, reference),
              children => children[2]?.state === 'running',
            )
            await cancelRun(tree, session)
          }
          const said = toolResults(await ended(tree, session, 1)).join('\n')
          expect(said).toContain(how === 'hangs' ? 'cancelled' : 'calls: 2 completed')
          expect(tablesHolding(tree.storageRoot, SECRET)).not.toEqual([])
          await pollUntil(
            'the records of the program and of its calls to be swept',
            async () => tablesHolding(tree.storageRoot, SECRET),
            tables => tables.length === 0,
          )
          expect(await askChildren(tree, reference)).toBe('denied')
          const entries = await historyOf(tree, session)
          expect(keptIn(entries).map(({ calls }) => calls.map(({ preview }) => preview))).toEqual(
            how === 'hangs' ? [] : [['service.env', null]],
          )
          for (const args of [
            ['read-history', '--session', session],
            ['read-history', '--session', session, '--json'],
            ['read-session-diagnostics', '--session', session, '--json'],
            ['search', '--exact', SECRET, '--any-visibility', '--json'],
          ]) {
            const read = await tree.cli(args)
            expect(read.status, read.stderr).toBe(0)
            expect(read.stdout).not.toContain(SECRET)
          }
          expect(seen.filter(asked => asked.carries(SECRET))).toEqual([])
        },
      )
      expect(exit).toBe(0)
    },
    300_000,
  )

  it('the result of a program that made every call it may, with long previews, stands beside what fits of them', async () => {
    const exit = await onReleaseTree(
      {
        script: modelOf([]),
        permission: 'bypass-permissions',
        extraHistoryKinds: ['message.system_reminder'],
      },
      async tree => {
        seed(tree)
        // In the background, where no limit of the foreground cuts it short on a busy machine.
        const session = await tree.startSession('start: many by background')
        const told = await pollUntil(
          'the outcome of the program',
          () => historyOf(tree, session),
          entries => keptIn(entries, 'message.system_reminder').length > 0,
        )
        const [kept] = keptIn(told, 'message.system_reminder')
        expect(JSON.stringify(told)).toContain('calls: 200 completed')
        const { calls, more, block } = kept!
        expect(calls.length + more).toBe(200)
        expect(more).toBeGreaterThan(0)
        expect(Buffer.byteLength(JSON.stringify(block))).toBeLessThanOrEqual(32_768)
      },
    )
    expect(exit).toBe(0)
  }, 300_000)
})

import { describe, expect, it, vi } from 'vitest'
import { createIndependentToolScope } from '@omne-harness/tool'
import { readJsonText } from '@omne-harness/json-text'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import {
  commandArguments,
  commandGuide,
  deriveDefinition,
} from '@omne-harness/tool-contract/provider'
import {
  attachBackgroundCalls,
  backgroundCallsOf,
  backgroundCallsToolModule,
  createBackgroundCallsAuthor,
  type BackgroundCallItem,
  type BackgroundOutputView,
  type BackgroundReply,
  type BackgroundStopAnswer,
  type BoundBackgroundCalls,
} from '@omne-harness/tool-definitions'
import { executeNamed, told } from './run-author.ts'

function scope() {
  const answer = createIndependentToolScope({
    limits: {
      authorBufferBytes: 65536,
      authorBufferItems: 100,
      authorWaitHistoryBytes: 65536,
      authorWaitHistoryItems: 100,
    },
    signal: new AbortController().signal,
    process: null,
    waits: null,
  })
  if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
  return answer.ok
}

function json(value: unknown) {
  const parsed = readJsonText(JSON.stringify(value), {
    maxBytes: 65536,
    maxDepth: 8,
    maxItems: 16,
    maxMembers: 16,
    maxStringLength: 4096,
    maxNumberLength: 32,
  })
  if (parsed.kind !== 'ok') throw new Error('test JSON')
  return parsed.value
}

function fixture(maximum = 65536) {
  const implementation = createBackgroundCallsAuthor(json({ resultMaxBytes: maximum }))
  if ('failure' in implementation) throw new Error(JSON.stringify(implementation.failure))
  const registration = readToolRegistration(implementation.ok)
  if (registration?.kind !== 'commands') throw new Error('commands')
  const slots = registration.operations
  const definition = deriveDefinition(
    {
      asset: { name: 'BkgToolCalls', adoption: backgroundCallsToolModule.executor },
      requiredCapabilities: [],
    },
    implementation.ok.facts,
  )
  function decode(command: string, params: unknown) {
    const operation = slots.find(([name]) => name === command)?.[1]
    if (operation === undefined || operation.author.kind !== 'ordinary')
      throw new Error('ordinary command')
    const text = JSON.stringify({ command, params })
    const cut = commandArguments(definition, command, {
      original: text,
      effective: text,
      complete: true,
    })
    return {
      author: operation.author,
      parsed: 'failure' in cut ? cut : operation.author.parameters.parse(cut.ok),
    }
  }
  async function run(command: string, params: unknown, port?: BoundBackgroundCalls) {
    const { author, parsed } = decode(command, params)
    if ('failure' in parsed) throw new Error(JSON.stringify(parsed.failure))
    const execution = port === undefined ? scope() : attachBackgroundCalls(scope(), port)
    const { executor } = author
    if (!('execute' in executor)) throw new Error('ordinary command')
    return (await told(() => executeNamed(command, executor, parsed.ok, null, execution))) as string
  }
  return { implementation: implementation.ok, definition, decode, run }
}

const item = (id: string, extra: Partial<BackgroundCallItem> = {}): BackgroundCallItem => ({
  id,
  intent: 'build the front end',
  action: 'Shell execute · pnpm build',
  status: 'running',
  stop: null,
  lastLine: 'step 3/7',
  note: null,
  ...extra,
})

function port(
  answers: Partial<{
    list: BackgroundReply<readonly BackgroundCallItem[]>
    output: BackgroundReply<BackgroundOutputView>
    terminate: BackgroundReply<BackgroundStopAnswer>
  }>,
): BoundBackgroundCalls {
  const none = { failure: { kind: 'unavailable', diagnostic: 'not set' } } as const
  return {
    list: vi.fn(async () => answers.list ?? none),
    output: vi.fn(async () => answers.output ?? none),
    terminate: vi.fn(async () => answers.terminate ?? none),
  }
}

describe('BkgToolCalls: one declaration slot, help from its guide, no background (C23)', () => {
  it('publishes four wrapped commands; it does not allow the background itself', () => {
    const test = fixture()
    if (test.definition.kind !== 'commands') throw new Error('commands')
    expect(test.definition.encoding).toBe('wrapped')
    expect(test.definition.commands.map(command => command.name)).toEqual([
      'help',
      'list',
      'output',
      'terminate',
    ])
    expect(test.implementation.facts.backgroundAllowed).toBe(false)
  })

  it('help answers the command guide, whole or for one command, without a binding', async () => {
    const test = fixture()
    if (test.definition.kind !== 'commands') throw new Error('commands')
    expect(await test.run('help', {})).toBe(
      `done BkgToolCalls help\n${commandGuide(test.definition, undefined)}`,
    )
    expect(await test.run('help', { name: 'output' })).toBe(
      `done BkgToolCalls help output\n${commandGuide(test.definition, 'output')}`,
    )
  })

  it.each([
    ['output', { id: 'x2' }, 'id: it takes text of the form ^(b[1-9][0-9]*|t[0-9a-f]{8})$'],
    ['output', { id: 'b0' }, 'id: it takes text of the form ^(b[1-9][0-9]*|t[0-9a-f]{8})$'],
    ['output', { id: 'b2', after: '' }, 'after: it must not be empty'],
    ['output', { id: 'b2', limit: 3 }, 'limit: there is no such field here; leave it out'],
    ['terminate', { id: 'b2' }, 'reason: it is missing; it takes text in quotes'],
    ['terminate', { id: 'b2', reason: '  ' }, 'reason: it takes one line that is not blank'],
    [
      'terminate',
      { id: 'b2', reason: 'two\nlines' },
      'reason: it takes one line that is not blank',
    ],
    ['terminate', { id: 'b2', reason: 'x'.repeat(501) }, 'reason: it takes at most 500 characters'],
    ['list', { all: true }, 'all: there is no such field here; leave it out'],
    ['help', { name: 'stop' }, 'name: it takes one of "help", "list", "output", "terminate"'],
  ])('%s %j is refused with %s', (command, params, reason) => {
    const parsed = fixture().decode(command, params).parsed
    expect(parsed).toMatchObject({ failure: { reason } })
  })

  it('without a binding each command answers unavailable and touches nothing', async () => {
    expect(await fixture().run('list', {})).toBe(
      'list broke inside: the calls in the background could not be reached: this call has no session. This is a fault of the tool, not of your call. Nothing was done.',
    )
  })

  it('attaches the port to the execution and removes it when the execution finishes', async () => {
    const bound = port({})
    const attached = attachBackgroundCalls(scope(), bound)
    expect(backgroundCallsOf(attached.context)).toBe(bound)
    await attached.finish('returned')
    expect(backgroundCallsOf(attached.context)).toBeUndefined()
  })
})

// The rows of the BkgToolCalls table as the author shows them; the binding decides the row.
describe('BkgToolCalls: the table as the model reads it (C23, C24)', () => {
  it('a short id that is not found: list leaves it out, output and terminate say not found', async () => {
    const test = fixture()
    const missing = { failure: { kind: 'not-found', id: 'b9' } } as const
    const bound = port({ list: { ok: [] }, output: missing, terminate: missing })
    expect(await test.run('list', {}, bound)).toBe(
      'done BkgToolCalls list\nNo calls in the background.',
    )
    for (const [command, params] of [
      ['output', { id: 'b9' }],
      ['terminate', { id: 'b9', reason: 'done' }],
    ] as const)
      expect(await test.run(command, params, bound)).toBe(
        `${command} did not run: no call b9 is in the background of this session. Sending it again will not help. Instead: BkgToolCalls list shows the short ids.`,
      )
  })

  it('queued, running, unknown and stopping rows list with their states, stops, last lines and what their tool says of them', async () => {
    const test = fixture()
    const bound = port({
      list: {
        ok: [
          item('b1', { status: 'queued', lastLine: null }),
          item('b2'),
          item('b3', { status: 'unknown', lastLine: null, intent: null }),
          item('b4', {
            status: 'stopping',
            stop: { by: 'user', reason: 'not needed', progress: 'accepted' },
          }),
          item('b5', { lastLine: null, note: 'It goes the cheap way.' }),
        ],
      },
    })
    expect(await test.run('list', {}, bound)).toBe(
      [
        'done BkgToolCalls list',
        'b1  queued  build the front end  Shell execute · pnpm build',
        'b2  running  build the front end  Shell execute · pnpm build  | step 3/7',
        'b3  unknown  (no intent)  Shell execute · pnpm build',
        'b4  stopping  build the front end  Shell execute · pnpm build  [stop accepted by user: not needed]  | step 3/7',
        'b5  running  build the front end  Shell execute · pnpm build',
        '    It goes the cheap way.',
        'You are woken when a call ends. With nothing else to do, end your turn.',
      ].join('\n'),
    )
  })

  it('output gives the state and one part with the position to read on; a part read again with it is new only', async () => {
    const test = fixture()
    const output = vi.fn(async ({ after }: { after: string | null }) => ({
      ok: {
        id: 'b2',
        status: 'running' as const,
        output: {
          kind: 'open' as const,
          text: after === null ? 'one\ntwo' : 'three',
          next: after === null ? '8' : '14',
        },
      },
    }))
    const bound = { ...port({}), output }
    expect(await test.run('output', { id: 'b2' }, bound)).toBe(
      'done BkgToolCalls output\nb2 running\none\ntwo\nnext: 8 (open; pass it as after to read only what is new)\nYou are woken when it ends. With nothing else to do, end your turn.',
    )
    expect(await test.run('output', { id: 'b2', after: '8' }, bound)).toBe(
      'done BkgToolCalls output\nb2 running\nthree\nnext: 14 (open; pass it as after to read only what is new)\nYou are woken when it ends. With nothing else to do, end your turn.',
    )
    expect(output.mock.calls.map(([input]) => input)).toEqual([
      { id: 'b2', after: null },
      { id: 'b2', after: '8' },
    ])
  })

  it.each([
    [
      'queued, no output yet',
      { id: 'b1', status: 'queued', output: { kind: 'none' } },
      'b1 queued\nNo output body: the call has written no output that can be read.\nYou are woken when it ends. With nothing else to do, end your turn.',
    ],
    [
      'ended, sealed',
      { id: 'b5', status: 'ended', output: { kind: 'sealed', text: 'done', next: '4' } },
      'b5 ended\ndone\nnext: 4 (sealed; pass it as after to read only what is new)\nThe call ended; its outcome is in a system reminder. Do not call it again to get it.',
    ],
    [
      'ended, none',
      { id: 'b6', status: 'ended', output: { kind: 'none' } },
      'b6 ended\nNo output body: the call has written no output that can be read.\nThe call ended; its outcome is in a system reminder. Do not call it again to get it.',
    ],
  ] as const)('output when %s', async (_name, view, text) => {
    const test = fixture()
    const bound = port({ output: { ok: view as BackgroundOutputView } })
    expect(await test.run('output', { id: view.id }, bound)).toBe(
      `done BkgToolCalls output\n${text}`,
    )
  })

  it.each([
    [
      undefined,
      'output broke inside: the output of b3 could not be read: Tool is away. This is a fault of the tool, not of your call. Nothing was done.',
    ],
    [
      'position',
      'output did not run: one thing to correct. after: it is not a position that output gave; leave it out to read the latest; you gave "9".',
    ],
    [
      'gone',
      'output did not run: the output of b3 is not kept any more. Sending it again will not help. Instead: its outcome is in the system reminder that said it ended.',
    ],
  ] as const)('output that cannot be read, the cause being %s', async (cause, text) => {
    const output = { kind: 'unreadable', reason: 'Tool is away', ...(cause && { cause }) } as const
    const view: BackgroundOutputView = { id: 'b3', status: 'unknown', output }
    expect(
      await fixture().run('output', { id: 'b3', after: '9' }, port({ output: { ok: view } })),
    ).toBe(text)
  })

  it('terminate answers requested, not stopped; an ended call has nothing to stop', async () => {
    const test = fixture()
    const terminate = vi.fn(async ({ id }: { id: string }) => ({
      ok: { id, kind: id === 'b5' ? ('ended' as const) : ('requested' as const) },
    }))
    const bound = { ...port({}), terminate }
    expect(await test.run('terminate', { id: 'b2', reason: 'not needed' }, bound)).toBe(
      'done BkgToolCalls terminate\nb2 stop requested. It has not stopped yet; its outcome arrives later as a system reminder that says you stopped it.',
    )
    expect(await test.run('terminate', { id: 'b5', reason: 'not needed' }, bound)).toBe(
      'done BkgToolCalls terminate\nb5 already ended; nothing to stop.',
    )
    expect(terminate.mock.calls[0]?.[0]).toEqual({ id: 'b2', reason: 'not needed' })
  })

  it('a denied or unavailable port answers with its reason', async () => {
    const test = fixture()
    const bound = port({ list: { failure: { kind: 'denied' } } })
    expect(await test.run('list', {}, bound)).toBe(
      'list did not run: this session may not use the calls in its background. Nothing in this call changes that: take another way, or tell the person.',
    )
    expect(await test.run('output', { id: 'b1' }, bound)).toBe(
      'output broke inside: the calls in the background could not be reached: not set. This is a fault of the tool, not of your call. Nothing was done.',
    )
  })

  it('preserves UTF-8 boundaries and continuation cursors across 240 randomized multi-byte over-budget outputs', async () => {
    const alphabet = ['a', 'Z', '0', '\n', '汉', '字', 'é', '🙂', '🚀', '—']
    let seed = 0x20260303
    const rand = () => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
      return seed
    }
    const distinct = new Set<string>()
    for (let trial = 0; trial < 240; trial += 1) {
      const maxBytes = 320 + (rand() % 600)
      const len = 180 + (rand() % 500)
      let body = ''
      for (let i = 0; i < len; i += 1) body += alphabet[rand() % alphabet.length]!
      const nextCursor = `cur-${trial}-${rand() % 10000}`
      const status = (rand() & 1) === 0 ? ('running' as const) : ('ended' as const)
      const kind = status === 'ended' ? ('sealed' as const) : ('open' as const)
      distinct.add(`${maxBytes}:${status}:${nextCursor}:${body.slice(0, 48)}`)
      const small = fixture(maxBytes)
      const bound = port({
        output: {
          ok: {
            id: 'b2',
            status,
            output: { kind, text: body, next: nextCursor },
          },
        },
      })
      const rendered = await small.run('output', { id: 'b2' }, bound)
      expect(new TextEncoder().encode(rendered).byteLength).toBeLessThanOrEqual(maxBytes)
      expect(rendered).not.toContain('�')
      expect(rendered).toContain(`done BkgToolCalls output\nb2 ${status}\n`)
      expect(rendered).toContain(
        `\nnext: ${nextCursor} (${kind}; pass it as after to read only what is new)`,
      )
    }
    console.log(`[BkgToolCalls.output property] distinct=${distinct.size}`)
    expect(distinct.size).toBeGreaterThanOrEqual(200)
    const tiny = fixture(96)
    const tinyAns = await tiny.run(
      'output',
      { id: 'b2' },
      port({
        output: {
          ok: {
            id: 'b2',
            status: 'running',
            output: { kind: 'open', text: 'x'.repeat(200), next: '9' },
          },
        },
      }),
    )
    expect(tinyAns).toBe(
      'output ran to its end and its effects stand, but its result cannot be given: it is larger than one result may be. Do not send it again; read it with BkgToolCalls output and a later after.',
    )
  })
})

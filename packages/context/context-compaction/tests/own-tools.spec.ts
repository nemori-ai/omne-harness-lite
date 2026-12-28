import { describe, expect, it } from 'vitest'
import type { VisibleHistoryEntry } from '@omne-harness/agent-contract'
import { judgeMessage, type Message } from '@omne-harness/message'
import { DEFAULT_COMPACTION_CONFIGURATION } from '../src/default-configuration.ts'
import { foldEntriesOf, isPriorFolded } from '../src/folded-entries.ts'
import { encodeFoldedState } from '../src/folded-encoder.ts'
import {
  assistantMessage,
  compactionEntryMessage,
  makeInput,
  nextMessageId,
  refOf,
  reminderMessage,
  userMessage,
} from './folded-fixture.ts'

const visibility = { toHuman: true, toModel: true }
type Facts = Readonly<{ outcome?: string; readOnly?: true }>

function result(callId: string, text: string, facts: Facts = {}): Message {
  const judged = judgeMessage({
    id: nextMessageId(),
    role: 'tool',
    blocks: [
      { kind: 'tool_result', id: `r_${callId}`, visibility, callId, ...facts },
      { kind: 'text', id: `rt_${callId}`, visibility, text },
    ],
  })
  if ('rejected' in judged) throw new Error(judged.rejected)
  return judged.ok
}

type Row = Readonly<{ message: Message; delivered?: true }>
function fold(rows: readonly Row[], budgetTokens = 20_000): string {
  const visible: VisibleHistoryEntry[] = rows.map(({ message, delivered }, at) => ({
    ref: refOf(`own_${at + 1}`),
    sequence: String(at + 1),
    message,
    represented: [message],
    ...(delivered === undefined ? {} : { delivered }),
  }))
  const entries = visible.map(({ ref, sequence, message }) => ({ ref, sequence, message }))
  const { input } = makeInput({ entries, archive: 'ses_own' })
  return encodeFoldedState({
    input: { ...input, history: { ...input.history, entries: visible } },
    summarized: foldEntriesOf(visible, input.history.logOrder),
    kind: 'compaction',
    genre: 'trajectory',
    configuration: DEFAULT_COMPACTION_CONFIGURATION,
    budgetTokens,
    meta: { epoch: 1, inv: 0, mut: 0, dup: 0, steps: 0 },
  })
}
const wrapped = (command: string, params: object) => ({ command, params })
let made = 0
function acted(name: string, args: object, text: string, facts: Facts = {}): readonly Row[] {
  const callId = `own-call-${(made += 1)}`
  return [
    { message: assistantMessage('', [{ callId, name, arguments: args }]) },
    { message: result(callId, text, facts) },
  ]
}
const receipts = (text: string) =>
  text
    .split('\n')
    .filter(line => /^\[e\d+ ACT\]: /u.test(line))
    .map(line => line.replace(/^\[e\d+ ACT\]: /u, ''))

// The texts are the ones the tools and the agent write today.
const SHELL = (code: number) =>
  `completed exit={"kind":"code","code":${code}} duration_ms=812\nstdout observed_bytes=40 facility_discarded_bytes=0`

/** The words the map lists of where things are. */
const mapped = (text: string): string[] =>
  [...text.matchAll(/^- e\d+\.\.e\d+[^\n]*?: \[([^\n]*?)\]/gmu)].flatMap(found =>
    (found[1] ?? '').split(', '),
  )

describe('the words the map lists', () => {
  const REQUEST = 'a82d7b58-4a17-4a81-9d30-43da93325562'
  const answer = `ticket ${REQUEST} at 66305:1297791\nthe code is 68b50c46`

  it('has the content a tool brought, not the numbers a machine made up beside it', () => {
    const words = mapped(fold(acted('lookup', { name: 'memo-16.txt' }, answer)))
    expect(words).toEqual(expect.arrayContaining(['68b50c46', 'memo-16.txt']))
    expect(words.join(' ')).not.toMatch(/a82d7b58|66305/u)
  })

  it('has none of them for being passed on in a call either', () => {
    const words = mapped(fold(acted('close', { ticket: REQUEST, name: 'memo-16.txt' }, 'closed')))
    expect(words).toContain('memo-16.txt')
    expect(words).not.toContain(REQUEST)
  })

  it.each([
    ['a person', userMessage(`look at ticket ${REQUEST}`)],
    ['the agent', assistantMessage(`The one to close is ${REQUEST}`)],
  ])('has one that %s spoke of', (_who, message) => {
    const rows = [{ message }, ...acted('lookup', { name: 'memo-16.txt' }, answer)]
    expect(mapped(fold(rows))).toContain(REQUEST)
  })
})

describe('what the fold keeps of the calls of our own tools', () => {
  it.each([
    [
      'a run that failed',
      acted('Shell', wrapped('execute', { script: 'pnpm test src/a.spec.ts' }), SHELL(2)),
      /^Shell execute\(pnpm test src\/a\.spec\.ts\)->exit=2/u,
    ],
    [
      'a run that passed',
      acted('Shell', wrapped('execute', { script: 'pnpm lint' }), SHELL(0)),
      /^Shell execute\(pnpm lint\)->exit=0/u,
    ],
    [
      'a run a signal ended',
      acted(
        'Shell',
        wrapped('execute', { script: 'sleep 9' }),
        'completed exit={"kind":"signal","signal":"SIGKILL"} duration_ms=9',
      ),
      /->exit=SIGKILL/u,
    ],
    [
      'an edit the tool refused',
      acted(
        'Files',
        wrapped('edit', { path: 'src/config.ts' }),
        'rejected request="r1" reason=conflict',
        { outcome: 'failed' },
      ),
      /^Files edit\(src\/config\.ts\)->err/u,
    ],
    [
      'the same, written before endings were kept',
      acted(
        'Files',
        wrapped('edit', { path: 'src/config.ts' }),
        'rejected request="r1" reason=conflict',
      ),
      /->err/u,
    ],
    [
      'a script tool that ended with a failure',
      acted(
        'build_site',
        { target: 'docs' },
        'failed exit=3\nstderr (its end):\nno such page\nstdout:\nbuilt 2 pages',
      ),
      /->exit=3/u,
    ],
    [
      'an answer that opens with why it was refused',
      acted(
        'SwitchWorkspace',
        { directory: '/repo' },
        'refused reason=not-permitted\nNothing changed.',
      ),
      /->err \(refused reason=not-permitted\)$/u,
    ],
    [
      'a read that found nothing',
      acted('Sessions', wrapped('read', { session: 'abc' }), 'not-found reason=no such session', {
        readOnly: true,
      }),
      /^Sessions read\(abc\)->err/u,
    ],
    [
      'a background call that is not there',
      acted(
        'BkgToolCalls',
        wrapped('terminate', { id: 'b7' }),
        'BkgToolCalls terminate: no call b7 in this Session. Use list for the short ids.',
      ),
      /->err/u,
    ],
    [
      'a failure whose own output says exit code 0',
      acted('Code', wrapped('execute', { code: 'run()' }), 'failed\nconsole:\nexit code: 0', {
        outcome: 'failed',
      }),
      /->err/u,
    ],
    [
      'a failure that says its own exit code',
      acted('Shell', wrapped('execute', { script: 'make' }), 'exit code: 2\nno rule', {
        outcome: 'failed',
      }),
      /->exit=2/u,
    ],
    [
      'a failure that says nothing',
      acted('Web', wrapped('fetch', { url: 'https://a.example/y' }), '', { outcome: 'failed' }),
      /->err$/u,
    ],
    [
      'an exit code far from both ends of a text as part of the text',
      acted(
        'Files',
        wrapped('info', { path: 'run.log' }),
        `${'line of the log\n'.repeat(60)}exit code: 3\n${'line of the log\n'.repeat(60)}`,
      ),
      /->ok/u,
    ],
    [
      'a deep path by its last three parts',
      acted('Files', wrapped('edit', { path: '/data/me/repo/packages/a/src/index.ts' }), 'done'),
      /^Files edit\(a\/src\/index\.ts\)->ok/u,
    ],
    [
      'a long script by its opening',
      acted('Shell', wrapped('execute', { script: `echo ${'x'.repeat(200)}` }), 'exit code: 0'),
      /^Shell execute\(echo x{64}\.\.\.\)->exit=0/u,
    ],
    [
      'what a person answered, though asking changes nothing',
      acted(
        'Ask',
        wrapped('ask', { questions: [{ title: 'Which database?' }] }),
        'Q1 Database: selected "Postgres"',
        { readOnly: true },
      ),
      /^Ask ask\(Which database\?\)->ok \(Q1 Database: selected "Postgres"\)$/u,
    ],
    [
      'why a tool refused, not how it is used',
      acted('Ask', wrapped('poll', {}), 'unknown command "poll"\nUse form for several values.'),
      /->err \(unknown command "poll"\)$/u,
    ],
    [
      'a call that was denied',
      acted(
        'Files',
        wrapped('write', { path: 'prod.yml' }),
        'The tool call did not run: a rule or a prohibition does not allow it. Making it again will not help: take another way, or tell the person what you need it for.',
        { outcome: 'denied' },
      ),
      /^Files write\(prod\.yml\)->denied/u,
    ],
    [
      'a call that was stopped',
      acted('Web', wrapped('fetch', { url: 'https://a.example/x' }), 'half', {
        outcome: 'stopped',
      }),
      /->stopped/u,
    ],
    [
      'a call that went on in the background',
      acted(
        'Shell',
        wrapped('execute', { script: 'pnpm build' }),
        'This call started in the background. It is still running, and this message is not its result.',
        { outcome: 'background' },
      ),
      /->background/u,
    ],
  ])('tells %s', (_what, rows, expected) => {
    expect(receipts(fold(rows))[0]).toMatch(expected)
  })

  it('does not take what a file says of an exit for how the call ended', () => {
    const rows = acted(
      'Files',
      wrapped('edit', { path: 'log.md' }),
      'done Files edit path=log.md\nthe old process exited with code 3 in the log',
    )
    expect(receipts(fold(rows))[0]).toMatch(/^Files edit\(log\.md\)->ok/u)
  })

  it('folds a run of reads into one line, and keeps a read that came to nothing', () => {
    const read = (path: string, facts: Facts = {}) =>
      acted('Files', wrapped('read', { path }), 'text of the page', { readOnly: true, ...facts })
    const rows = [
      ...read('src/a.ts'),
      ...read('src/b.ts'),
      ...read('src/c.ts'),
      ...read('src/gone.ts', { outcome: 'failed' }),
    ]
    const lines = receipts(fold(rows))
    expect(lines[0]).toBe(
      'Read/Search x3 (Files read(src/a.ts), Files read(src/b.ts), Files read(src/c.ts))',
    )
    expect(lines[1]).toMatch(/^Files read\(src\/gone\.ts\)->err/u)
  })
})

describe('a message with several calls', () => {
  const calls = (names: readonly string[], text: string, facts: (at: number) => Facts) => {
    const made = names.map((path, at) => ({
      callId: `many-${path}-${at}`,
      name: 'Files',
      arguments: wrapped(facts(at).readOnly ? 'read' : 'edit', { path }),
    }))
    return [
      { message: assistantMessage(text, made) },
      ...made.map(({ callId }, at) => ({ message: result(callId, 'done', facts(at)) })),
    ]
  }
  const six = ['a.ts', 'b.ts', 'c.ts', 'd.ts', 'e.ts', 'f.ts']

  it('tells the one that failed before those that went well, and how many are left out', () => {
    const last = (at: number): Facts => (at === 5 ? { outcome: 'denied' } : {})
    expect(receipts(fold(calls(six, '', last)))[0]).toMatch(
      /^Files edit\(a\.ts\)->ok.*; Files edit\(f\.ts\)->denied.*; \+2 more$/u,
    )
    const spoken = fold(calls(six, 'Updating the configs.', last))
    expect(spoken).toMatch(
      /outcome: Files edit\(a\.ts\)->ok[^;]*; Files edit\(f\.ts\)->denied[^;]*; \+4 more/u,
    )
  })

  it('counts every read of a message, and tells of a read that stands alone', () => {
    const reads = (): Facts => ({ readOnly: true })
    expect(receipts(fold(calls(six, '', reads)))[0]).toMatch(/^Read\/Search x6 \(/u)
    expect(receipts(fold(calls(['a.ts'], '', reads)))[0]).toBe('Read/Search x1 (Files read(a.ts))')
  })
})

describe('what the fold keeps of what was asked', () => {
  it('keeps what a person said when many reports would take its place', () => {
    const asked = Array.from({ length: 12 }, (_, at) => ({
      message: userMessage(`Please look after the harbor lamps of quay ${'abcdefghijkl'[at]}.`),
    }))
    const reports = Array.from({ length: 60 }, (_, at) => ({
      message: reminderMessage(`The background call b${at} ended: you must read ${at} pages.`),
      delivered: true as const,
    }))
    const text = fold([...asked, ...reports], 4_500)
    expect(text.match(/harbor lamps of quay [a-l]\./gu)?.length).toBeGreaterThanOrEqual(12)
    const told = text.match(/\[sent by the system\] The background call b\d+/gu) ?? []
    expect(told.length).toBeGreaterThan(0)
    expect(told.length).toBeLessThan(60)
    expect(told.at(-1)).toContain('b59')
  })

  it('tells a standing reminder once over several compactions', () => {
    const again = {
      message: reminderMessage('Keep going until the goal is met.'),
      delivered: true,
    } as const
    const before = fold([again, { message: userMessage('Go on.') }])
    const covers = { from: refOf('own_1'), to: refOf('own_2') }
    const text = fold([{ message: compactionEntryMessage(before, covers) }, again])
    expect(text).toContain('Go on.')
    expect(text.match(/Keep going until the goal is met\./gu)).toHaveLength(1)
  })

  const brief = 'Dispatched work: port the parser. Never touch the public API of src/api.ts.'

  it('keeps work handed to the session, marked as nothing a person typed', () => {
    const text = fold([
      { message: reminderMessage(brief), delivered: true },
      { message: userMessage('Also keep the old tests.') },
    ])
    expect(text).toContain(`e1: [sent by the system] ${brief}`)
    expect(text).toContain('e2: Also keep the old tests.')
  })

  it('leaves out what tells the agent of the state of things: it is told whole again', () => {
    const state = 'Runtime context: zebraWorkspaceDirectory=/repo/zebra-crossing.md'
    const text = fold([{ message: reminderMessage(state) }, { message: userMessage('Go on.') }])
    expect(text).not.toContain('zebra')
  })

  it('tells a standing reminder once, where it came last', () => {
    const again = {
      message: reminderMessage('Keep going until the goal is met.'),
      delivered: true,
    } as const
    const text = fold([again, { message: userMessage('Go on.') }, again, again])
    expect(text.match(/Keep going until the goal is met\./gu)).toHaveLength(1)
    expect(text).toContain('e4: [sent by the system] Keep going')
  })

  it('keeps what a person said aloud', () => {
    const judged = judgeMessage({
      id: nextMessageId(),
      role: 'user',
      blocks: [
        {
          kind: 'voice',
          id: 'said-1',
          visibility,
          ref: {
            storage: 'media',
            key: 'k1',
            mediaType: 'audio/wav',
            bytes: '4',
            digest: `sha256:${'a'.repeat(64)}`,
          },
          transcript: 'Never deploy on a Friday.',
        },
      ],
    })
    if ('rejected' in judged) throw new Error(judged.rejected)
    expect(fold([{ message: judged.ok }])).toContain('e1: Never deploy on a Friday.')
  })
})

describe('what counts as a fold made before', () => {
  const entryOf = (message: Message) =>
    foldEntriesOf(
      [{ ref: refOf('own_f'), sequence: '1', message, represented: [message] }],
      [refOf('own_f')],
    )[0]!
  const baton =
    '[OMNE_CONTINUITY_BATON_V1]\n[OMNE_WZ_SPINE_V3]\n[OMNE_FOLD_META epoch=0 inv=0 mut=0 dup=0 steps=0]'

  it('is a baton a session was handed, and not a message or a result that quotes one', () => {
    expect(isPriorFolded(entryOf(reminderMessage(baton)))).toBe(true)
    expect(isPriorFolded(entryOf(userMessage(baton)))).toBe(false)
    expect(isPriorFolded(entryOf(result('q', `grep: ${baton}`)))).toBe(false)
    expect(isPriorFolded(entryOf(reminderMessage(`see ${baton}`)))).toBe(false)
  })
})

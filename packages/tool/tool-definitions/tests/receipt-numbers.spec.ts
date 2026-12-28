import { expect, it } from 'vitest'
import type { CommandOutcome } from '@omne-harness/execution-environment-contract'
import { createFilesAuthor, createShellAuthor } from '@omne-harness/tool-definitions'
import { asRead, filesConstruction, filesFixture } from './fixtures/files.ts'
import { shellFixture } from './fixtures/shell.ts'
import { run, value } from './run-author.ts'

const FILES: readonly [command: string, params: object][] = [
  ['read', { path: 'a.txt' }],
  ['info', { path: 'a.txt' }],
  ['write', { path: 'new.txt', text: 'x', mode: 'create' }],
  ['write', { path: 'a.txt', text: 'x', mode: 'replace' }],
  ['write', { path: 'a.txt', text: 'x', mode: 'append' }],
  ['write', { path: 'new.txt', text: 'x', mode: 'append' }],
  ['edit', { path: 'a.txt', old_text: 'a', new_text: 'b' }],
  ['patch', { edits: [{ path: 'a.txt', old_text: 'a', new_text: 'b' }] }],
  ['list', { path: '.' }],
  ['find', { path: '.', pattern: '*.txt' }],
  ['mkdir', { path: 'made' }],
  ['delete', { path: 'a.txt' }],
  ['move', { path: 'a.txt', target: 'b.txt' }],
  ['copy', { path: 'a.txt', target: 'b.txt' }],
]

it.each(FILES)(
  'the receipt of Files %s %j carries no number a call cannot be given back',
  async (command, params) => {
    const author = value(createFilesAuthor(filesConstruction()))
    const { environment } = filesFixture({ 'a.txt': 'a' })
    const text = await run(author, command, params, asRead(environment))
    expect(text).toMatch(/^done\b/u)
    // The fixture calls every request "fixture", and an object "opaque:" and its path.
    expect(text).not.toMatch(/fixture|opaque|generation|batch/u)
  },
)

it('the receipt of a read still gives the version a later write can name', async () => {
  const author = value(createFilesAuthor(filesConstruction()))
  const { environment } = filesFixture({ 'a.txt': 'a' })
  expect(await run(author, 'read', { path: 'a.txt' }, asRead(environment))).toBe(
    'done\npath="a.txt" version="1"\noffset_bytes=0 next_offset_bytes=1 eof=true\na',
  )
})

const ended = (residue?: unknown) =>
  ({
    kind: 'completed',
    exit: { kind: 'code', code: 0 },
    durationMs: 1,
    ...(residue === undefined ? {} : { residue }),
  }) as unknown as Partial<CommandOutcome>
const LEFT = { id: 'left', generation: '1' }

it.each([
  ['nothing told of what it left', undefined, false],
  ['nothing left', { kind: 'none' }, false],
  [
    'processes that stay, which are named on their own line',
    { kind: 'retained', process: LEFT, processes: 1 },
    false,
  ],
  ['processes still being stopped', { kind: 'stopping', reason: 'capacity' }, true],
  ['no telling what is left', { kind: 'unknown' }, true],
])('a command that ended with %s names its process: %#', async (_what, residue, isNamed) => {
  const fixture = shellFixture()
  const { command } = fixture.environment
  const environment = {
    ...fixture.environment,
    command: {
      ...command,
      start: async (request: Parameters<typeof command.start>[0]) => {
        const started = await command.start(request)
        if (started.kind !== 'done') return started
        const result = started.value.result.then(outcome => ({ ...outcome, ...ended(residue) }))
        return { ...started, value: { ...started.value, result } }
      },
    },
  } as typeof fixture.environment
  const text = await run(
    value(createShellAuthor(fixture.config)),
    'execute',
    { script: 'x' },
    environment,
  )
  expect(text.split('\n')[0]).toMatch(isNamed ? /^done process=\{"id":/u : /^done output_mode=/u)
  if (residue?.kind === 'retained') expect(text).toContain(`process=${JSON.stringify(LEFT)}`)
})

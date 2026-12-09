import { afterEach, describe, expect, it, vi } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import { evidence, operationId } from '@omne-harness/session-contract/testing'
import { unpackText } from '@omne-harness/sql-contract/worker'
import { createSessionJournalInterpretationPlugin } from '../src/cordis/journal-interpretation.ts'
import { ok, operation } from './fixtures/common-journal.ts'
import { nodeFailed } from './fixtures/finish.ts'
import { finishWrite, takeLoop } from './fixtures/loop-writes.ts'
import { cordisScene, handed, sqlScene, type SqlScene } from './fixtures/sql-scene.ts'

const scenes: SqlScene[] = []
const disposers: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const dispose of disposers.splice(0).reverse()) await dispose()
  for (const s of scenes.splice(0)) await s.close()
})

type Head = Readonly<{ ended: string | null; settled: string | null }>

function headOf(s: SqlScene): Head | null {
  const row = s.controls?.select(
    `SELECT ended, settled FROM er_execution WHERE execution = '${s.execution}'`,
  ).rows[0]
  if (row === undefined) return null
  const text = (cell: unknown) => (cell === null ? null : String(cell))
  return { ended: text(row[0]), settled: text(row[1]) }
}

const entriesOf = (s: SqlScene, kind: string): { body: Record<string, unknown> }[] =>
  (
    s.controls?.select(`SELECT entry FROM sl_entry WHERE kind = '${kind}' ORDER BY position`)
      .rows ?? []
  ).map(
    ([cell]) =>
      JSON.parse(cell instanceof Uint8Array ? unpackText(cell) : String(cell)) as {
        body: Record<string, unknown>
      },
  )

async function opened(name: string) {
  const s = await sqlScene(name)
  scenes.push(s)
  const c = await cordisScene(s)
  disposers.push(() => c.dispose())
  const interpretation = createSessionJournalInterpretationPlugin<string>({
    coordinator: async () => succeed(s.access.principal),
  })
  await c.mount(interpretation.plugin)
  const target = { tenant: s.access.tenant, session: s.access.session, execution: s.execution }
  const ports = c.ports()
  const receipt = ok(await ports.loopJournal.openLoop(s.openInput)).receipt
  ok(await handed(s, String(s.initial.id), receipt.evidence))
  await takeLoop({ access: s.access, execution: s.execution, view: ports })
  return { s, ports, interpret: async () => ok(await interpretation.interpret(target)) }
}

// The coordinator closes the Run because the Agent refused to resume it; the execution record stays as it is.
async function boundRun(s: SqlScene): Promise<void> {
  const work = ok(await s.port.readWork(s.sessionAccess))
  if (work.run.kind !== 'active') throw new Error('an active Run expected')
  ok(
    await s.port.commit({
      access: s.sessionAccess,
      command: {
        kind: 'finishRun',
        input: {
          ...s.sessionAccess,
          operation: operationId('bound'),
          run: work.run.run,
          expected: work.run.revision,
          bounded: {
            kind: 'drive-refused',
            failure: 'invalid',
            field: 'execution',
            reason: 'halted 3 times at call-1 on invalid',
            inputs: [],
          },
        },
      },
      guards: [],
    }),
  )
}

const cause = evidence('abandon-cause')

describe('abandoning an execution record (Agent SPEC「放弃」)', () => {
  it('is refused while the Run of the execution has no terminal, and the record stays open', async () => {
    const { s, ports } = await opened('abandon-active')
    const before = ok(await ports.loopJournal.loadLoop({ ...s.access, execution: s.execution }))

    const answer = await ports.journal.abandon({
      ...s.access,
      execution: s.execution,
      operation: operation('abandon-early'),
      cause,
    })

    expect(answer).toEqual(
      fail({
        kind: 'invalid',
        field: 'execution',
        reason: 'the Run of the execution has no terminal',
      }),
    )
    expect(headOf(s)).toEqual({ ended: null, settled: null })
    const after = ok(await ports.loopJournal.loadLoop({ ...s.access, execution: s.execution }))
    expect(after.revision).toBe(before.revision)
    expect(after.state.kind).not.toBe('ended')
  })

  it('ends the open record as failed once the Run has its terminal, and the record settles when the Session has received the end', async () => {
    const { s, ports, interpret } = await opened('abandon-bounded')
    await interpret()
    await boundRun(s)
    const terminals = entriesOf(s, 'run.terminal')
    expect(terminals).toHaveLength(1)
    const input = { ...s.access, execution: s.execution, operation: operation('abandon'), cause }

    const receipt = ok(await ports.journal.abandon(input))

    expect(headOf(s)?.ended).not.toBeNull()
    expect(ok(await ports.journal.abandon(input))).toEqual(receipt)
    await interpret()
    await vi.waitFor(() => expect(headOf(s)?.settled ?? null).not.toBeNull(), { timeout: 5000 })
    expect(entriesOf(s, 'run.terminal')).toEqual(terminals)
    expect(entriesOf(s, 'history.annotated').map(entry => entry.body['terminal'])).toContainEqual(
      expect.objectContaining({ outcome: 'failed' }),
    )
    expect(
      await ports.journal.abandon({ ...input, operation: operation('abandon-again') }),
    ).toEqual(fail({ kind: 'terminal' }))
  })

  it('closes the observation an ended record still owes after its end, so that the record settles; a record that owes nothing answers terminal', async () => {
    const { s, ports, interpret } = await opened('abandon-observing')
    const scene = { access: s.access, execution: s.execution, view: ports }
    const ends = await finishWrite(scene, 'end', { kind: 'fail', failure: nodeFailed() })
    ok(
      await ports.loopJournal.appendLoop({
        ...ends,
        append: [
          { kind: 'agent-pass', call: 0, point: 'after_terminal', action: null, chain: [] },
          ...ends.append,
        ],
      }),
    )
    await interpret()
    await interpret()
    expect(headOf(s)).toMatchObject({ settled: null })
    expect(headOf(s)?.ended).not.toBeNull()

    ok(
      await ports.journal.abandon({
        ...s.access,
        execution: s.execution,
        operation: operation('abandon-observation'),
        cause,
      }),
    )

    await interpret()
    await vi.waitFor(() => expect(headOf(s)?.settled ?? null).not.toBeNull(), { timeout: 5000 })
  })
})

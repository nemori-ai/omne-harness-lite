import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Attendance, WorkSnapshot } from '@omne-harness/session-contract'
import {
  evidence,
  operationId,
  ordinaryInput,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { turn } from './fixtures/control-fixture.ts'
import { endRun } from './fixtures/ended-run.ts'
import { read, takenRun } from './fixtures/failed-run.ts'
import { harness, TENANT_A, type Harness } from './fixtures/harness.ts'

const open: Harness[] = []
afterEach(async () => {
  for (const h of open.splice(0)) await h.close()
})

const settle = async () => {
  for (let round = 0; round < 30; round += 1) await turn()
}
const runOf = ({ run }: WorkSnapshot) => (run.kind === 'active' ? run.run : run.kind)
const SECOND = ordinaryInput('second').input

/** A Run that took `input-1` and saved a handoff. */
async function handedOff(attendance?: Attendance) {
  const { h, handed } = await takenRun(open, attendance)
  const { run } = await read(h)
  if (run.kind !== 'active') throw new Error('expected an active Run')
  succeeded(
    await h.faces('coordinator').work.endCompaction({
      ...h.access(),
      operation: operationId('handoff'),
      participation: {
        execution: run.execution.execution,
        operation: 'agent-processed',
        joint: 'processed',
        written: '2',
        handover: evidence('processed'),
      },
      ended: {
        ending: 'handoff-advised',
        calledFor: 'budget',
        reason: 'sensor',
        baton: { text: 'the baton', archive: null, diagnostic: 'sensor' },
      },
      completion: evidence('handoff/completion'),
    }),
    'endCompaction',
  )
  return { h, handed, first: run.run }
}

const pause = (h: Harness) =>
  h.faces('coordinator').work.pauseRun({
    principal: 'system:coordinator',
    tenant: TENANT_A,
    session: h.access().session,
    interruptions: 3,
    traced: null,
  })

describe('a Run that saved a handoff', () => {
  it('is handed no more input: what comes waits for the Run that goes on, which its end opens', async () => {
    const { h, handed, first } = await handedOff()
    await h.accept('second')
    await settle()
    expect(handed).toEqual(['input-1'])
    await endRun(h)
    await vi.waitFor(async () => expect(runOf(await read(h))).toMatch(/^run_/))
    const next = await read(h)
    expect(runOf(next)).not.toBe(first)
    expect(next.segment?.ordinal).toBe(2)
    expect(next.run).toMatchObject({ initial: [SECOND, next.goingOn?.input] })
  })

  it.each([
    ['attended', 'waits for the person', true],
    ['unattended', 'is over', false],
  ] as const)('whose unit is paused: work that is %s %s', async (attendance, _what, goesOn) => {
    const { h } = await handedOff(attendance)
    succeeded(await pause(h), 'pauseRun')
    await settle()
    const paused = await read(h)
    expect(paused.run).toMatchObject({ kind: 'terminal', terminal: { outcome: 'handed-off' } })
    expect(paused.goingOn !== undefined).toBe(goesOn)
  })
})

it('a Run that goes on is replayed under the start that opened it, after a process that never invoked it', async () => {
  const { h, first } = await handedOff()
  h.setDrive(false)
  await endRun(h)
  await vi.waitFor(async () => expect((await read(h)).run.kind).toBe('active'))
  const opened = await read(h)
  const { backend } = h
  const again = await harness({
    backend: { name: backend.name, open: async () => ({ ...backend, dispose: async () => {} }) },
    advance: true,
  })
  open.unshift(again)
  again.bindings.controls.bind(TENANT_A, h.access().session)
  succeeded(await again.instance.maintain(TENANT_A), 'maintain')
  await vi.waitFor(async () => expect((await read(again)).handed).toHaveLength(1))
  expect(again.diagnostics()).toEqual([])
  expect(runOf(await read(again))).toBe(runOf(opened))
  expect(runOf(opened)).not.toBe(first)
})

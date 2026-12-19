// A paused unit's holder writes only the outcome of the open Run (SE-53 of #2381): a failed terminal whose end
// names the cause, the count and what the count rests on. It writes nothing when no Run is open.
import { describe, expect, it } from 'vitest'
import { expectedRevision, judgeWaiting, type BoundedClose } from '@omne-harness/session-contract'
import { operationId, refused, succeeded } from '@omne-harness/session-contract/testing'
import { decodeEntry, type SessionEntry } from '../src/entries.ts'
import { open } from './scene.ts'

type Scene = Awaited<ReturnType<typeof open>>

const paused = (traced: string | null): BoundedClose => ({
  kind: 'unit-paused',
  interruptions: 3,
  traced,
})

async function close(s: Scene, bounded: BoundedClose, run?: string) {
  const active = run ?? (await s.active()).run.run
  return s.commit({
    kind: 'finishRun',
    input: {
      ...s.base,
      operation: operationId('unit-paused'),
      run: active as never,
      expected: expectedRevision(await s.read(), 'finishRun'),
      bounded,
    },
  })
}

function terminals(s: Scene): Extract<SessionEntry, { kind: 'run.terminal' }>[] {
  return s.port.controls
    .entriesOf(s.base.tenant, s.base.session)
    .filter(row => row.kind === 'run.terminal')
    .map(row => {
      const decoded = decodeEntry(row)
      if (!('ok' in decoded) || decoded.ok.kind !== 'run.terminal') throw new Error('undecodable')
      return decoded.ok
    })
}

describe('the outcome a paused unit writes', () => {
  it('ends the open Run as failed, names the cause and the count in its end, and keeps the inputs pending', async () => {
    const s = await open()
    await s.accept('second')
    const before = await s.read()
    const { run } = await s.active()
    succeeded(await close(s, paused(null)), 'finishRun')

    const after = await s.read()
    expect(after.run).toMatchObject({
      kind: 'terminal',
      terminal: { run: run.run, outcome: 'failed' },
    })
    expect(after.pending).toEqual(before.pending)
    const [terminal] = terminals(s)
    expect(terminal?.end).toEqual({
      conclusion: 'fail',
      failure: { kind: 'unit-paused', interruptions: 3, traced: null },
    })
    expect(terminal?.bounded).toEqual(paused(null))
  })

  it('carries the first line of the error when the fallen process pointed at this unit', async () => {
    const s = await open()
    succeeded(await close(s, paused('RangeError: Maximum call stack size exceeded')), 'finishRun')
    expect(terminals(s)[0]?.end?.failure).toEqual({
      kind: 'unit-paused',
      interruptions: 3,
      traced: 'RangeError: Maximum call stack size exceeded',
    })
  })

  it('leaves an attended session waiting for a person on that Run, with its pending input', async () => {
    const s = await open()
    await s.accept('second')
    const { run } = await s.active()
    const pending = (await s.read()).pending.length
    succeeded(await close(s, paused(null)), 'finishRun')
    const after = await s.read()
    expect(judgeWaiting(after)).toMatchObject({ run: run.run, pending })
  })

  it('writes nothing when the session has no open Run', async () => {
    const s = await open()
    const { run } = await s.active()
    succeeded(await close(s, paused(null)), 'finishRun')
    const written = terminals(s).length
    refused(await close(s, paused(null), run.run), 'finishRun')
    expect(terminals(s)).toHaveLength(written)
  })
})

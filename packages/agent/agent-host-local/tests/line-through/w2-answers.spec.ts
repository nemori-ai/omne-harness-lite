// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentClock, AgentLoopJournal, Failure } from '@omne-harness/agent-contract'
import { agentClockKey, agentMaterialsKey } from '@omne-harness/agent-cordis-contract/cordis'
import { operationId } from '@omne-harness/session-contract/testing'
import { intakeAccess, ok } from './world.ts'
import { loopJournal } from './loop-world.ts'
import { nextCheck, openW2World, replyText, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

type Journal = Pick<AgentLoopJournal<unknown>, 'appendLoop' | 'loadLoop'>
const warned = (w: W2World, prefix: string) => w.warnings.filter(text => text.startsWith(prefix))
const stops = (w: W2World) => warned(w, 'agent run stopped on a failure')

// A world whose record answers the way `patch` says; the Model answers each request with a reply.
async function answering(name: string, patch: (journal: Journal, original: Journal) => void) {
  const w = await openW2World({
    model: () => ({ parts: [replyText('reply', 'done')], reason: 'stop' }),
  })
  worlds.push(w)
  const journal = loopJournal(w) as Journal
  const original: Journal = {
    appendLoop: journal.appendLoop.bind(journal),
    loadLoop: journal.loadLoop.bind(journal),
  }
  patch(journal, original)
  await w.createSession(name)
  return w
}

const once = (failure: Failure) => {
  let given = false
  return () => (given ? null : ((given = true), failure))
}

describe('11c: each kind of failure a port answers has one handling (G1, G2)', () => {
  it('a read that answers unavailable once waits on the dependency and goes on, with no stop', async () => {
    const away = once({ kind: 'unavailable', owner: 'test-journal', diagnostic: 'away' })
    let reads = 0
    const w = await answering('read-away', (journal, original) => {
      journal.loadLoop = input => {
        reads += 1
        const failure = reads === 3 ? away() : null
        return failure === null ? original.loadLoop(input) : Promise.resolve({ failure })
      }
    })
    await w.runRound(1, 'hello', 15_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(stops(w)).toEqual([])
  })

  it('a commit whose outcome is unknown is submitted again as it was and recognised: its entries land once', async () => {
    let unknown = true
    const takes: unknown[] = []
    const w = await answering('commit-unknown', (journal, original) => {
      journal.appendLoop = async input => {
        if (String(input.operation) === 'loop-1-take') takes.push(structuredClone(input))
        const answer = await original.appendLoop(input)
        if (!unknown || String(input.operation) !== 'loop-1-take') return answer
        unknown = false
        return { failure: { kind: 'commit-unknown', operation: input.operation } }
      }
    })
    await w.runRound(1, 'hello', 15_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(stops(w)).toEqual([])
    expect(takes).toHaveLength(2)
    expect(takes[1]).toEqual(takes[0])
  })

  it('a commit that throws is taken as unknown, not as a node fault', async () => {
    let throws = true
    const w = await answering('commit-throws', (journal, original) => {
      journal.appendLoop = input => {
        if (throws && String(input.operation) === 'loop-1-take') {
          throws = false
          return Promise.reject(new Error('the store went away mid-write'))
        }
        return original.appendLoop(input)
      }
    })
    const round = w.runRound(1, 'hello', 15_000)
    await w.until(() => !throws, 10_000)
    await nextCheck(w)
    await round
    expect(await w.lastOutcome()).toBe('completed')
    expect(warned(w, 'agent run ended with a failure')).toEqual([])
  })

  it('a definite refusal of a commit ends the execution failed as a node failure, with no stop', async () => {
    const w = await answering('commit-refused', (journal, original) => {
      journal.appendLoop = input =>
        String(input.operation) === 'loop-1-take'
          ? Promise.resolve({
              failure: { kind: 'invalid', field: 'storage', reason: 'command_limit' },
            })
          : original.appendLoop(input)
    })
    await w.runRound(1, 'hello', 15_000)
    expect(await w.lastOutcome()).toBe('failed')
    const [ended] = w.endedRuns()
    if (ended === undefined) throw new Error('the Run did not end')
    expect(await w.runEnd(ended.run)).toMatchObject({
      failure: { kind: 'node-failed', category: 'rejected', failureKind: 'invalid' },
    })
    expect(stops(w)).toEqual([])
  })

  it('a commit answered unavailable once did not land: it waits on the dependency and is written again, with no stop', async () => {
    const away = once({ kind: 'unavailable', owner: 'test-journal', diagnostic: 'away' })
    let takes = 0
    const w = await answering('commit-away', (journal, original) => {
      journal.appendLoop = input => {
        if (String(input.operation) !== 'loop-1-take') return original.appendLoop(input)
        takes += 1
        const failure = away()
        return failure === null ? original.appendLoop(input) : Promise.resolve({ failure })
      }
    })
    await w.runRound(1, 'hello', 15_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(takes).toBe(2)
    expect(stops(w)).toEqual([])
  })

  it('a commit answered busy once waits and goes on: busy is not a node fault', async () => {
    const busy = once({ kind: 'busy' })
    const w = await answering('commit-busy', (journal, original) => {
      journal.appendLoop = input => {
        const failure = String(input.operation) === 'loop-1-take' ? busy() : null
        return failure === null ? original.appendLoop(input) : Promise.resolve({ failure })
      }
    })
    await w.runRound(1, 'hello', 15_000)
    expect(await w.lastOutcome()).toBe('completed')
    expect(stops(w)).toEqual([])
  })

  it('a commit the record denies stops the drive without ending the execution: the denial is the Agent own', async () => {
    const w = await answering('commit-denied', (journal, original) => {
      journal.appendLoop = input =>
        String(input.operation) === 'loop-1-take'
          ? Promise.resolve({ failure: { kind: 'denied', action: 'appendLoop' } })
          : original.appendLoop(input)
    })
    await w.accept('denied-in', 'hello')
    await w.until(() => stops(w).length > 0, 15_000)
    expect(stops(w)[0]).toContain('failure=denied')
    expect(w.endedRuns()).toEqual([])
    expect(warned(w, 'agent run ended with a failure')).toEqual([])
  })

  it('a revoked advance waits for its reason: a cancel that comes ends the Run cancelled, with no stop', async () => {
    const revoked = once({ kind: 'stale-advance' })
    let attempted = false
    const w = await answering('revoked', (journal, original) => {
      journal.appendLoop = input => {
        attempted ||= String(input.operation) === 'loop-1-take'
        const failure = String(input.operation) === 'loop-1-take' ? revoked() : null
        return failure === null ? original.appendLoop(input) : Promise.resolve({ failure })
      }
    })
    await w.accept('revoked-in', 'hello')
    await w.until(() => attempted, 10_000)
    const { run } = ok(await w.transactions.readWork(intakeAccess))
    if (run.kind !== 'active') throw new Error(`the Run is ${run.kind}`)
    const operation = operationId('revoked-cancel')
    ok(
      await w.intake.work.cancelRun({
        ...intakeAccess,
        operation,
        run: run.run,
        urgency: 'graceful',
      }),
    )
    await w.until(async () => (await w.lastTerminal()) === String(run.run), 15_000)
    expect(await w.lastOutcome()).toBe('cancelled')
    expect(stops(w)).toEqual([])
  })
})

type Preserving = Record<'preserve', (input: Readonly<{ identity: string }>) => Promise<unknown>>

describe('11c: a revoked advance whose attachment another drive took over (G1-3)', () => {
  it('this drive yields: it reports no stop and counts none', async () => {
    let revoked = false
    let superseded = 0
    const w = await answering('superseded', (journal, original) => {
      journal.appendLoop = input => {
        if (revoked || String(input.operation) !== 'loop-1-take') return original.appendLoop(input)
        revoked = true
        return Promise.resolve({ failure: { kind: 'stale-advance' } })
      }
      journal.loadLoop = async input => {
        const read = await original.loadLoop(input)
        if (!revoked || 'failure' in read || read.ok.executionAttachment === null) return read
        superseded += 1
        const taken = { ...read.ok.executionAttachment, executionAttachment: 'another-attachment' }
        return { ok: { ...read.ok, executionAttachment: taken } } as never
      }
    })
    await w.accept('superseded-in', 'hello')
    await w.until(() => revoked, 10_000)
    await nextCheck(w)
    await w.until(() => superseded > 0, 10_000)
    await new Promise(resolve => setTimeout(resolve, 200))
    expect(stops(w)).toEqual([])
  })
})

describe('11c: a cancel established after a pass read is met where the pass writes (G1-4)', () => {
  it('a cancel after the request is fixed, before the commit that sends it: that commit does not land, the call is not sent', async () => {
    const w = await openW2World({
      model: () => ({ parts: [replyText('reply', 'done')], reason: 'stop' }),
    })
    worlds.push(w)
    let cancelled: string | null = null
    const materials = w.ctx.get(agentMaterialsKey) as unknown as Preserving
    const preserve = materials.preserve.bind(materials)
    materials.preserve = async input => {
      if (cancelled === null && input.identity.endsWith('/request')) {
        const { run } = ok(await w.transactions.readWork(intakeAccess))
        if (run.kind !== 'active') throw new Error(`the Run is ${run.kind}`)
        cancelled = String(run.run)
        const operation = operationId('fenced-cancel')
        const cancel = { ...intakeAccess, operation, run: run.run, urgency: 'graceful' } as const
        ok(await w.intake.work.cancelRun(cancel))
      }
      return preserve(input)
    }
    const landed: string[] = []
    const journal = loopJournal(w) as Journal
    const append = journal.appendLoop.bind(journal)
    journal.appendLoop = async input => {
      const answer = await append(input)
      if (!('failure' in answer)) landed.push(String(input.operation))
      return answer
    }
    await w.createSession('fenced')
    await w.accept('fenced-in', 'hello')
    await w.until(async () => cancelled !== null && (await w.lastTerminal()) === cancelled, 15_000)
    expect(await w.lastOutcome()).toBe('cancelled')
    expect(landed.filter(operation => operation.endsWith('-issue'))).toEqual([])
    expect(w.modelCalls).toEqual([])
    expect(stops(w)).toEqual([])
  })
})

describe('11c: an idle drive checks on the assembled clock (G1-7)', () => {
  it('a check the clock cannot time stops the drive with the clock failure', async () => {
    const never = new Promise<void>(() => undefined)
    const w = await openW2World({
      model: () => ({ parts: [replyText('held', 'held')], reason: 'stop', hold: never }),
    })
    worlds.push(w)
    await w.createSession('untimed')
    await w.accept('untimed-in', 'hello')
    await w.until(() => w.modelCalls.length === 1, 10_000)
    await w.until(async () => (await w.modelReferences()).length === 1, 10_000)
    const clock = w.ctx.get(agentClockKey) as unknown as AgentClock | undefined
    if (clock === undefined) throw new Error('no agent clock is assembled')
    clock.now = () =>
      Promise.resolve({
        failure: { kind: 'unavailable', owner: 'test-clock', diagnostic: 'no time' },
      })
    await nextCheck(w)
    await w.until(() => stops(w).length > 0, 10_000)
    expect(stops(w)).toEqual([expect.stringContaining('failure=unavailable')])
    expect(stops(w)[0]).toContain('test-clock')
  })
})

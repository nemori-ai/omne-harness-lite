import { afterEach, describe, expect, it } from 'vitest'
import {
  decodeActionId,
  decodeInputId,
  type DurableEvidence,
  type PendingCall,
  type Waiting,
} from '@omne-harness/agent-contract'
import { sampleReceivedModelResult } from '@omne-harness/agent-contract/testing'
import type { SessionLogCommitObservation, WorkSnapshot } from '@omne-harness/session-contract'
import {
  assistantMessage,
  guard,
  operationId,
  ordinaryInput,
} from '@omne-harness/session-contract/testing'
import {
  EXECUTION_RECORD_HANDLERS,
  SESSION_READ_PROTOCOL,
  SESSION_WORK_HANDLER,
  decodeSessionWork,
} from '@omne-harness/session-storage-sql/participants'
import { readExecutionInterpretation } from '../src/cordis/journal-state.ts'
import { evidence, ok, operation, submitInput } from './fixtures/common-journal.ts'
import { handed, sqlScene, type SqlScene } from './fixtures/sql-scene.ts'
import {
  askedOf,
  commitOf,
  issue,
  nextCall,
  takeLoop,
  type LoopWrite,
} from './fixtures/loop-writes.ts'

const scenes: SqlScene[] = []
afterEach(async () => {
  for (const s of scenes.splice(0)) await s.close()
})

async function scene(name: string) {
  const s = await sqlScene(name)
  scenes.push(s)
  return s
}

const work = async (s: SqlScene): Promise<WorkSnapshot> =>
  ok(await s.port.readWork(s.sessionAccess))

/** An append of what `change` writes on the record as it reads now; one with no entry of its own asks a call. */
async function committed(
  s: SqlScene,
  label: string,
  change: (loaded: Awaited<ReturnType<typeof loadOf>>) => Partial<LoopWrite>,
) {
  const loaded = await loadOf(s)
  const written = change(loaded)
  const write = { append: [askedOf(nextCall(loaded), label)], ...written }
  return ok(await s.view.loopJournal.appendLoop(await commitOf(s, label, write)))
}

const loadOf = async (s: SqlScene) =>
  ok(await s.view.loopJournal.loadLoop({ ...s.access, execution: s.execution }))

async function started(s: SqlScene) {
  const opened = ok(await s.view.loopJournal.openLoop(s.openInput))
  ok(await handed(s, String(s.initial.id), opened.receipt.evidence))
  await takeLoop(s, 'take')
}

function modelWait(s: SqlScene) {
  const result = sampleReceivedModelResult(s.access.tenant, 'kinds')
  if (result.delivery.producer !== 'model') throw new Error('fixture: a Model entry')
  const pending: Extract<PendingCall, { kind: 'model' }> = {
    kind: 'model',
    purpose: 'main',
    action: ok(decodeActionId('action')),
    reference: result.delivery.key.reference,
    consumption: result.consumption,
    position: result.consumer,
    fixed: evidence('request'),
  }
  return pending
}

function factKinds(s: SqlScene): Record<string, readonly string[]> {
  if (s.controls === null) throw new Error('the double storage is expected')
  const rows = s.controls.select(
    `SELECT eseq, kinds FROM er_fact WHERE eseq IS NOT NULL AND execution = '${s.execution}' ORDER BY eseq`,
  ).rows
  return Object.fromEntries(
    rows.map(([sequence, kinds]) => [String(sequence), JSON.parse(String(kinds)) as string[]]),
  )
}

const lookup = (s: SqlScene) => ({
  lookup: (input: { tenant: string }) =>
    Promise.resolve(
      input.tenant === s.domain.scope.tenant
        ? ({ kind: 'ready', domain: s.domain } as const)
        : ({ kind: 'unregistered' } as const),
    ),
})

async function interpretation(s: SqlScene, after = '0') {
  const read = await readExecutionInterpretation(
    { storage: { ...s.storage, database: {} }, tenantDomainLookup: lookup(s) },
    { tenant: s.access.tenant, session: s.access.session, execution: s.execution, after },
  )
  if (read.kind !== 'read' || read.execution === null) throw new Error('the execution is not read')
  return read.execution
}

async function commitEvents(s: SqlScene) {
  const snapshot = await work(s)
  if (snapshot.run.kind !== 'active') throw new Error('an active Run is expected')
  const view = await interpretation(s, snapshot.run.execution.readThrough)
  for (const event of view.events) {
    if (event.consequences === null) throw new Error(`event ${event.sequence} is not decided`)
    if (event.consequences.every(item => item.kind === 'observed')) continue
    const observation: SessionLogCommitObservation = {
      tenant: s.access.tenant,
      session: s.access.session,
      run: snapshot.run.run,
      execution: s.execution,
      sequence: event.sequence,
      revision: view.revision,
      executionEvidence: view.head ?? (null as never),
      source: event.source,
      consequences: event.consequences,
      operation: operationId(`log-${event.sequence}`),
    }
    const commitLog = s.port.commitLog
    if (commitLog === undefined) throw new Error('the storage port offers commitLog')
    ok(await commitLog({ observation }))
  }
}

describe('the kinds of a fact row are the kinds of its normalized consequences', () => {
  it('input-taken, an observed message, a Model call wait and a dependency wait: equal kinds, and Session accepts the consequences', async () => {
    const s = await scene('kinds-equal')
    await started(s)
    await committed(s, 'message', () => ({
      events: [{ kind: 'message', message: assistantMessage('m'), source: evidence('message') }],
    }))
    const pending = modelWait(s)
    const modelWaits: Waiting[] = [{ kind: 'producer', pending }]
    await issue(s, 'model-wait', [pending], { events: [{ kind: 'waiting', waits: modelWaits }] })
    const dependency: Waiting[] = [{ kind: 'dependency', owner: 'test', position: 'p' }]
    await committed(s, 'dependency-wait', () => ({
      events: [{ kind: 'waiting', waits: dependency }],
    }))

    const view = await interpretation(s)
    const kinds = factKinds(s)
    expect(kinds).toEqual({
      '1': ['input-taken'],
      '2': ['observed'],
      '3': ['call-registration', 'registered-waiting'],
      '4': ['registered-waiting'],
    })
    for (const event of view.events)
      expect(event.consequences?.map(item => item.kind)).toEqual(kinds[event.sequence])

    await commitEvents(s)
    const snapshot = await work(s)
    expect(snapshot.run.kind === 'active' ? snapshot.run.execution.readThrough : null).toBe('4')
    expect(
      snapshot.callRegistrations?.some(item => item.consumption === String(pending.consumption)),
    ).toBe(true)
  })
})

describe('the reverse input directory row of an open names the original attempt', () => {
  it('the attempt of the open is the advance of the Run that started the execution', async () => {
    const s = await scene('kinds-attempt')
    const before = await work(s)
    if (before.run.kind !== 'active' || before.run.advance === null)
      throw new Error('an active Run with an advance is expected')
    ok(await s.view.loopJournal.openLoop(s.openInput))
    if (s.controls === null) throw new Error('the double storage is expected')
    const rows = s.controls.select('SELECT input, attempt FROM er_admission_attempt_idx').rows
    expect(rows.map(row => row.map(String))).toEqual([
      [String(s.initial.id), String(before.run.advance.attempt)],
    ])
  })
})

describe('an event whose consequences the publication does not decide', () => {
  it('a control event has the deferred marker and its evidence; until it is interpreted, a Session decision that needs it answers unavailable', async () => {
    const s = await scene('kinds-control')
    await started(s)
    await commitEvents(s)
    ok(
      await s.view.journal.control({
        ...s.access,
        execution: s.execution,
        operation: operation('control-cancel'),
        command: { kind: 'cancel', reason: evidence('cancel-reason') },
      }),
    )
    const view = await interpretation(s, '1')
    expect(view.events.map(event => [event.sequence, event.consequences])).toEqual([['2', null]])
    expect(view.events[0]?.control?.records.map(record => record.command)).toEqual(['cancel'])
    expect(factKinds(s)['2']).toEqual(['deferred'])
    const value = ordinaryInput('input-2')
    const accepted = ok(
      await s.port.commit({
        access: s.sessionAccess,
        command: {
          kind: 'accept',
          input: {
            tenant: s.access.tenant,
            session: s.access.session,
            operation: operationId('accept-2'),
            value,
          },
        },
        guards: [guard('evidence-bridge', 'ordinary-intake', value)],
      }),
    )
    const input = {
      id: ok(decodeInputId('input-2')),
      source: (accepted as { source: DurableEvidence }).source,
      content: value.message,
      priority: 'ordinary' as const,
    }
    const receipt = ok(
      await s.view.journal.submit(submitInput(s.access, s.execution, operation('submit-2'), input)),
    )
    expect(await handed(s, 'input-2', receipt.evidence)).toMatchObject({
      failure: { kind: 'unavailable' },
    })
  })
})

describe('path P: the interpretation plugin reads the events after its progress from the fact rows', () => {
  async function eventful(name: string) {
    const s = await scene(name)
    await started(s)
    await committed(s, 'message', () => ({
      events: [{ kind: 'message', message: assistantMessage('m'), source: evidence('message') }],
    }))
    const pending = modelWait(s)
    const modelWaits: Waiting[] = [{ kind: 'producer', pending }]
    await issue(s, 'model-wait', [pending], { events: [{ kind: 'waiting', waits: modelWaits }] })
    ok(
      await s.view.journal.control({
        ...s.access,
        execution: s.execution,
        operation: operation('control-cancel'),
        command: { kind: 'cancel', reason: evidence('cancel-reason') },
      }),
    )
    return s
  }

  async function readsDuring<T>(s: SqlScene, handler: string, run: () => Promise<T>) {
    if (s.controls === null) throw new Error('the double storage is expected')
    const from = s.controls.reads.length
    const value = await run()
    return { value, reads: s.controls.reads.slice(from).filter(item => item === handler).length }
  }

  type Facts = { events: { consequences: unknown; control: unknown; sequence: string }[] }
  const rewriteFacts = (s: SqlScene, change: (output: Facts) => Facts) => {
    s.rewriteReads.current = (request, answer) =>
      request.handler === EXECUTION_RECORD_HANDLERS.events && answer.kind === 'read'
        ? { ...answer, output: change(structuredClone(answer.output) as Facts) as never }
        : answer
  }

  it('gives the events after every progress from the event rows alone, and reads no batch', async () => {
    const s = await eventful('facts-equal')
    for (const after of ['0', '1', '2', '3', '4']) {
      const facts = await readsDuring(s, EXECUTION_RECORD_HANDLERS.facts, () =>
        interpretation(s, after),
      )
      expect(facts.reads).toBe(0)
      expect(facts.value.events.map(event => event.sequence)).toEqual(
        ['1', '2', '3', '4'].slice(Number(after)),
      )
      const kinds = factKinds(s)
      for (const event of facts.value.events)
        expect(event.consequences?.map(item => item.kind) ?? []).toEqual(
          kinds[event.sequence]?.filter(kind => kind !== 'deferred') ?? [],
        )
    }
  })

  it('reads one fact row per event after the progress, however many came before', async () => {
    const s = await eventful('facts-rows')
    if (s.controls === null) throw new Error('the double storage is expected')
    const rows = (after: string) =>
      s.controls!.select(
        `SELECT COUNT(*) FROM er_fact WHERE eseq > ${after} AND execution = '${s.execution}'`,
      ).rows[0]?.[0]
    for (const after of ['0', '3']) {
      let returned = -1
      rewriteFacts(s, output => {
        returned = output.events.length
        return output
      })
      await interpretation(s, after)
      s.rewriteReads.current = null
      expect(BigInt(returned)).toBe(BigInt(rows(after) as bigint))
    }
  })

  it('a missing fact row is a gap: unavailable, never the events after it', async () => {
    const s = await eventful('facts-gap')
    rewriteFacts(s, output => ({
      ...output,
      events: output.events.filter(fact => fact.sequence !== '2'),
    }))
    const read = await readExecutionInterpretation(
      { storage: { ...s.storage, database: {} }, tenantDomainLookup: lookup(s) },
      { tenant: s.access.tenant, session: s.access.session, execution: s.execution, after: '0' },
    )
    expect(read).toMatchObject({
      kind: 'unavailable',
      diagnostic: expect.stringContaining('gap at sequence 2'),
    })
  })

  type Page = Facts & { next: string | null; revision: string; emittedThrough: string }
  const onePerPage = (page: Page): Page =>
    page.events.length <= 1
      ? page
      : { ...page, events: page.events.slice(0, 1), next: page.events[0]!.sequence }
  const rewritePages = (s: SqlScene, change: (page: Page, after: string) => Page) => {
    const asked: string[] = []
    s.rewriteReads.current = (request, answer) => {
      if (request.handler !== EXECUTION_RECORD_HANDLERS.events || answer.kind !== 'read')
        return answer
      const after = (request.input as { after: string }).after
      asked.push(after)
      return { ...answer, output: change(structuredClone(answer.output) as Page, after) as never }
    }
    return asked
  }
  const readOf = (s: SqlScene, after = '0') =>
    readExecutionInterpretation(
      { storage: { ...s.storage, database: {} }, tenantDomainLookup: lookup(s) },
      { tenant: s.access.tenant, session: s.access.session, execution: s.execution, after },
    )

  it('a missing last fact row is not the end: unavailable, not a shorter read', async () => {
    const s = await eventful('facts-tail')
    rewriteFacts(s, output => ({
      ...output,
      events: output.events.filter(fact => fact.sequence !== '4'),
    }))
    expect(await readOf(s)).toMatchObject({
      kind: 'unavailable',
      diagnostic: expect.stringContaining('end at sequence 3, before 4'),
    })
  })

  it('facts over several pages are read page by page to the end, as one read gives them', async () => {
    const s = await eventful('facts-pages')
    const whole = await interpretation(s)
    const asked = rewritePages(s, page => onePerPage(page))
    expect(await interpretation(s)).toEqual(whole)
    expect(asked).toEqual(['0', '1', '2', '3'])
  })

  it('a head that moves between pages starts the read again; one that keeps moving is unavailable after three tries', async () => {
    const s = await eventful('facts-moving')
    const whole = await interpretation(s)
    let firsts = 0
    const movingFor = (tries: number) => (page: Page, after: string) => {
      if (after === '0') firsts += 1
      const shrunk = onePerPage(page)
      return after !== '0' && firsts <= tries
        ? { ...shrunk, revision: String(BigInt(shrunk.revision) + 1n) }
        : shrunk
    }
    rewritePages(s, movingFor(1))
    expect(await interpretation(s)).toEqual(whole)
    expect(firsts).toBe(2)
    firsts = 0
    rewritePages(s, movingFor(Number.POSITIVE_INFINITY))
    expect(await readOf(s)).toMatchObject({
      kind: 'unavailable',
      diagnostic: expect.stringContaining('kept changing'),
    })
    expect(firsts).toBe(3)
  })

  it('an execution of another session reads as none', async () => {
    const s = await eventful('facts-other-session')
    const read = await readExecutionInterpretation(
      { storage: { ...s.storage, database: {} }, tenantDomainLookup: lookup(s) },
      {
        tenant: s.access.tenant,
        session: 'another-session' as never,
        execution: s.execution,
        after: '0',
      },
    )
    expect(read).toEqual({ kind: 'read', execution: null })
  })
})

describe('a publication replaces the index of the held Session snapshot', () => {
  it('the next readWork reads no whole snapshot, and answers what a whole read gives', async () => {
    const s = await scene('publish-index')
    if (s.controls === null) throw new Error('the double storage is expected')
    await started(s)
    await work(s)
    await committed(s, 'message', () => ({
      events: [{ kind: 'message', message: assistantMessage('m'), source: evidence('message') }],
    }))
    const from = s.controls.reads.length
    const held = await work(s)
    expect(s.controls.reads.slice(from).filter(item => item === SESSION_WORK_HANDLER)).toEqual([])
    const whole = await s.storage.read({
      domain: s.domain,
      handler: SESSION_WORK_HANDLER,
      protocol: SESSION_READ_PROTOCOL,
      requestKey: 'publish-index-whole',
      input: { tenant: s.domain.scope.tenant, session: s.access.session },
    })
    if (whole.kind !== 'read') throw new Error('the whole read failed')
    const decoded = decodeSessionWork(whole.output)
    expect(decoded?.kind).toBe('state')
    expect(held).toEqual(decoded?.kind === 'state' ? decoded.snapshot : null)
  })
})

describe('a joint commit with a Session participation folds its batch', () => {
  it('the next readWork reads no whole snapshot, and answers what a whole read gives', async () => {
    const s = await scene('joint-fold')
    if (s.controls === null) throw new Error('the double storage is expected')
    await started(s)
    const before = await work(s)
    const message = assistantMessage('answer')
    await committed(s, 'joint-message', () => ({
      events: [{ kind: 'message', message, source: evidence('message-admission') }],
      caller: {
        kind: 'message',
        message,
        source: evidence('message-source'),
        admission: evidence('message-admission'),
      },
    }))
    const from = s.controls.reads.length
    const held = await work(s)
    expect(s.controls.reads.slice(from).filter(item => item === SESSION_WORK_HANDLER)).toEqual([])
    expect(BigInt(held.revision)).toBe(BigInt(before.revision) + 1n)
    const whole = await s.storage.read({
      domain: s.domain,
      handler: SESSION_WORK_HANDLER,
      protocol: SESSION_READ_PROTOCOL,
      requestKey: 'joint-fold-whole',
      input: { tenant: s.domain.scope.tenant, session: s.access.session },
    })
    if (whole.kind !== 'read') throw new Error('the whole read failed')
    const decoded = decodeSessionWork(whole.output)
    expect(held).toEqual(decoded?.kind === 'state' ? decoded.snapshot : null)
  })
})

describe('a wait for many things at once', () => {
  it('commits and reads back whatever the number of waits: the list is a block, the fact a reference', async () => {
    const s = await scene('many-waits')
    await started(s)
    const waits: Waiting[] = Array.from({ length: 200 }, (_, index) => ({
      kind: 'dependency',
      owner: 'test',
      position: `position-${String(index)}`,
    }))
    await committed(s, 'many-waits', () => ({ events: [{ kind: 'waiting', waits }] }))
    // A loop execution keeps its waits in its events, not in its state: a fresh reader reads them back whole.
    const read = { ...s.access, execution: s.execution, after: null, limit: 10 }
    const page = ok(await s.fresh().journal.output.read(read))
    expect(page.kind === 'page' && page.events.at(-1)?.body).toEqual({ kind: 'waiting', waits })
  })
})

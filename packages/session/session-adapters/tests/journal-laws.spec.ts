import { describe, expect, it } from 'vitest'
import { DEFAULT_SESSION_INTAKE_LIMITS, MAX_RIDING_INPUTS } from '@omne-harness/session-contract'
import { EXECUTION_BATCH_MAX_FACTS } from '@omne-harness/session-storage-sql/participants'
import {
  BATCH_MAX_FACTS,
  BATCH_OVERHEAD_BYTES,
  FACT_MAX_BYTES,
  answer,
  batchBytes,
  batchOf,
  bytesOf,
  decodeRows,
  emptyExecutionView,
  emptySessionView,
  encodeBatch,
  factKey,
  fold,
  foldAll,
  foldItems,
  viewDigest,
  viewText,
  type FactBody,
  type FactRow,
  type OperationEntry,
  type EventView,
  type PublishedBatch,
  type SessionJournalView,
  type Stamp,
} from '../src/journal/index.ts'
import {
  ok,
  operation as journalOperation,
  scene as journalScene,
} from './fixtures/common-journal.ts'
import { handed, take } from './fixtures/progression.ts'
import { feed, finishLoop, issue } from './fixtures/loop-writes.ts'
import { toolCall } from './fixtures/tool-call.ts'
import { bytesOfBatches, evidence, scene } from './fixtures/journal-facts.ts'
import { forAll, random } from './fixtures/property.ts'

const mint = { owner: 'laws', session: 'session-1' }
const scope = { tenant: 'tenant-1', session: 'session-1' }

// The view a fold leaves and every item it handed out, open or closed, as the store keeps them.
function itemStore() {
  let view = emptySessionView()
  const families = new Map<string, Map<string, unknown>>()
  const family = (execution: string, name: string) => {
    const key = `${execution}\0${name}`
    const found = families.get(key) ?? new Map<string, unknown>()
    families.set(key, found)
    return found
  }
  return {
    get view() {
      return view
    },
    land(batch: PublishedBatch) {
      const landed = foldItems(view, batch)
      view = landed.view
      for (const change of landed.changes)
        family(batch.execution, change.family).set(change.item, change.body)
    },
    item: (execution: string, name: string, item: string) => family(execution, name).get(item),
    count: (execution: string, name: string) => family(execution, name).size,
  }
}

function rowsOf(log: readonly PublishedBatch[]): FactRow[] {
  const rows: FactRow[] = []
  const eseq = new Map<string, number>()
  for (const batch of log) {
    const encoded = encodeBatch(scope, batch.pub, eseq.get(batch.execution) ?? 0, batch)
    if ('failure' in encoded) throw new Error(JSON.stringify(encoded.failure))
    rows.push(...encoded.ok.rows)
    eseq.set(batch.execution, encoded.ok.eseqNext)
  }
  return rows
}

describe('F1 determinism: one fact sequence folds to one view', () => {
  it('two folds of the same log have the same digest, whatever the kinds and the order', () => {
    forAll('F1', {
      runs: 60,
      generate: rng => scene(rng),
      check: ({ log }) => {
        const first = foldAll(log)
        const second = foldAll(log)
        if (viewDigest(first) !== viewDigest(second)) return 'two folds differ'
        if (first.head !== log.length) return `head ${first.head} is not ${log.length}`
        return null
      },
    })
  })

  it('a fold through the stored rows is the fold of the batches (encode then decode)', () => {
    forAll('rows', {
      runs: 40,
      generate: rng => scene(rng),
      check: ({ log }) => {
        const decoded = decodeRows(rowsOf(log))
        if ('failure' in decoded) return `rows do not decode: ${JSON.stringify(decoded.failure)}`
        const direct = foldAll(log)
        const through = foldAll(decoded.ok)
        if (viewDigest(direct) !== viewDigest(through)) return 'the rows fold to another view'
        const rows = rowsOf(log)
        for (const execution of direct.executions.values())
          for (const event of execution.events) {
            const row = rows.find(
              item =>
                item.execution === execution.execution &&
                item.pub === event.pub &&
                item.ord === event.ord,
            )
            if (row?.eseq !== event.eseq) return `eseq ${event.eseq} is not in the row`
          }
        return null
      },
    })
  })
})

describe('F2 prefix closure: the view at pub p depends on the facts at pub <= p only', () => {
  it('replacing every batch after p leaves the fold of the prefix unchanged', () => {
    forAll('F2', {
      runs: 40,
      generate: rng => ({ scene: scene(rng), cut: rng.int(40) }),
      check: ({ scene: { log }, cut }) => {
        const p = Math.min(cut, log.length)
        const prefix = log.slice(0, p)
        const altered = [
          ...prefix,
          ...log.slice(p).map(batch => ({
            ...batch,
            facts: [{ kind: 'ack.through', sequence: 999 } satisfies FactBody],
          })),
        ]
        const fromPrefix = foldAll(prefix)
        const fromAlteredThenCut = foldAll(altered.slice(0, p))
        if (viewDigest(fromPrefix) !== viewDigest(fromAlteredThenCut))
          return 'prefix depends on later facts'
        let step: SessionJournalView = emptySessionView()
        for (const batch of prefix) step = fold(step, batch)
        if (viewDigest(step) !== viewDigest(fromPrefix)) return 'stepwise prefix differs'
        return null
      },
    })
  })
})

describe('F3 incremental equals whole: a cached view plus the missed batches is the fold from the start', () => {
  const law =
    (foldFrom: (view: SessionJournalView, batch: PublishedBatch) => SessionJournalView) =>
    ({ scene: { log }, cut }: { scene: ReturnType<typeof scene>; cut: number }) => {
      const k = Math.min(cut, log.length)
      let cached = emptySessionView()
      for (const batch of log.slice(0, k)) cached = foldFrom(cached, batch)
      let incremental = cached
      for (const batch of log.slice(k)) incremental = foldFrom(incremental, batch)
      let whole = emptySessionView()
      for (const batch of log) whole = foldFrom(whole, batch)
      return viewDigest(incremental) === viewDigest(whole)
        ? null
        : `incremental differs at k=${k}:\n${viewText(incremental).slice(0, 400)}\n${viewText(whole).slice(0, 400)}`
    }

  it('holds for the fold, for every split point', () => {
    forAll('F3', {
      runs: 60,
      generate: rng => ({ scene: scene(rng), cut: rng.int(40) }),
      check: law(fold),
    })
  })

  it('negative control: a fold that reads anything but its arguments breaks the law', () => {
    let seen = 0
    const broken = (view: SessionJournalView, batch: PublishedBatch): SessionJournalView => {
      seen += 1
      const folded = fold(view, batch)
      return { ...folded, head: folded.head + seen }
    }
    const rng = random(7)
    const value = { scene: scene(rng, { rounds: 3, executions: 1 }), cut: 2 }
    expect(law(broken)(value)).not.toBeNull()
  })

  it('folding a batch already folded (pub <= head) is the identity', () => {
    const { log } = scene(random(11), { rounds: 2 })
    const view = foldAll(log)
    expect(viewDigest(fold(view, log[0]!))).toBe(viewDigest(view))
    expect(viewDigest(fold(view, log.at(-1)!))).toBe(viewDigest(view))
  })
})

describe('F4 answers derive from the batch: no stored copy, one batch per operation', () => {
  it('the answer of a batch is the same before and after any later batch is folded', () => {
    forAll('F4', {
      runs: 40,
      generate: rng => scene(rng),
      check: ({ log }) => {
        let view = emptySessionView()
        const first = new Map<string, string>()
        for (const batch of log) {
          view = fold(view, batch)
          first.set(batch.envelope.op, JSON.stringify(answer(mint, view, batch)))
        }
        for (const batch of log) {
          const again = JSON.stringify(answer(mint, view, batch))
          if (again !== first.get(batch.envelope.op))
            return `the answer of ${batch.envelope.op} changed`
        }
        return null
      },
    })
  })

  it('a recognition advances no revision and answers with the revision of the batch it recognizes', () => {
    forAll('recognize', {
      runs: 40,
      generate: rng => scene(rng),
      check: ({ log }) => {
        const index = itemStore()
        for (const batch of log) {
          const before = index.view.executions.get(batch.execution)?.revision ?? 0
          index.land(batch)
          const after = index.view.executions.get(batch.execution)!.revision
          const recognition = batch.facts.find(fact => fact.kind === 'op.recognized')
          if (recognition?.kind === 'op.recognized') {
            if (after !== before) return 'a recognition advanced the revision'
            const target = index.item(batch.execution, 'op', recognition.target) as
              | OperationEntry
              | undefined
            const entry = index.item(batch.execution, 'op', batch.envelope.op) as
              | OperationEntry
              | undefined
            if (target === undefined || entry?.revision !== target.revision)
              return 'a recognition answers another revision than its target'
          } else if (batch.facts.length === 0) {
            if (after !== before) return 'an envelope-only batch advanced the revision'
          } else if (after !== before + 1) return `a batch advanced by ${after - before}`
        }
        return null
      },
    })
  })

  it('the revision index names the batch that reached each revision, so a recognition needs no scan of the log', () => {
    forAll('reached', {
      runs: 40,
      generate: rng => scene(rng),
      check: ({ log }) => {
        const index = itemStore()
        for (const batch of log) {
          const before = index.view.executions.get(batch.execution)?.revision ?? 0
          const held = index.count(batch.execution, 'reached')
          index.land(batch)
          const after = index.view.executions.get(batch.execution)!
          if (after.reached.size !== 0) return 'the revision index stayed in memory'
          const reached = index.item(batch.execution, 'reached', String(after.revision)) as
            | Stamp
            | undefined
          if (after.revision !== before) {
            if (reached?.op !== batch.envelope.op || reached.pub !== batch.pub)
              return `revision ${String(after.revision)} is not indexed to its batch`
          } else if (index.count(batch.execution, 'reached') !== held)
            return 'a batch that advanced nothing changed the index'
          if (index.count(batch.execution, 'reached') !== after.revision)
            return `the index holds ${String(index.count(batch.execution, 'reached'))} entries at revision ${String(after.revision)}`
        }
        return null
      },
    })
  })

  it('one batch per operation: a second batch of an operation opens its op item again, which the store refuses (P6)', () => {
    const { log } = scene(random(3), { rounds: 2, executions: 1 })
    const view = foldAll(log)
    const repeated: PublishedBatch = { ...log[2]!, pub: log.length + 1 }
    const { changes } = foldItems(view, repeated)
    expect(changes).toContainEqual(
      expect.objectContaining({ family: 'op', item: repeated.envelope.op, change: 'opened' }),
    )
  })

  it('negative control: a retry that re-executes appends a second batch; decide refuses the repeated keys', () => {
    const { log } = scene(random(5), { rounds: 1, executions: 1, finish: false })
    const view = foldAll(log)
    const execution = view.executions.get(log[0]!.execution)!
    const intend = log.find(batch => batch.facts.some(fact => fact.kind === 'step.begun'))!
    const refused = batchOf(execution, intend.envelope, intend.facts)
    expect(refused).toEqual({ kind: 'repeated', key: factKey(intend.facts[0]!) })
  })
})

describe('F5 no copy: a fact holds references, never the content of another owner', () => {
  it('every generated fact is under FACT_MAX_BYTES and free of content members', () => {
    forAll('F5', {
      runs: 40,
      generate: rng => scene(rng),
      check: ({ log }) => {
        for (const batch of log)
          for (const fact of batch.facts) {
            if (bytesOf(fact) > FACT_MAX_BYTES) return `${fact.kind} is ${bytesOf(fact)} bytes`
            const encoded = encodeBatch(scope, batch.pub, 0, batch)
            if ('failure' in encoded) return JSON.stringify(encoded.failure)
          }
        return null
      },
    })
  })

  it('an oversize fact is refused as oversize, and the batch is not encoded (P3 run-time guard)', () => {
    const { log } = scene(random(9), { rounds: 1, executions: 1 })
    const batch = log[0]!
    const big: FactBody = {
      kind: 'wait.entered',
      step: 's' as never,
      waits: { digest: 'x'.repeat(FACT_MAX_BYTES), size: 1 },
    }
    const encoded = encodeBatch(scope, batch.pub, 0, { ...batch, facts: [...batch.facts, big] })
    expect(encoded).toMatchObject({
      failure: { kind: 'oversize', factKind: 'wait.entered', ord: batch.facts.length + 1 },
    })
  })

  it('every accepted fact count leaves room for the physical batch envelope', () => {
    expect(BATCH_MAX_FACTS).toBeGreaterThan(
      2 * (MAX_RIDING_INPUTS + DEFAULT_SESSION_INTAKE_LIMITS.maxPendingInputs),
    )
    const { log } = scene(random(9), { rounds: 1, executions: 1 })
    const batch = log[0]!
    for (const count of [0, 1, 2, ...[2, 1, 0].map(less => EXECUTION_BATCH_MAX_FACTS - less)]) {
      const facts: FactBody[] = Array.from({ length: count }, (_, index) => ({
        kind: 'ack.through',
        sequence: index + 1,
      }))
      const encoded = encodeBatch(scope, batch.pub, 0, { ...batch, facts })
      if (count < EXECUTION_BATCH_MAX_FACTS) {
        expect(encoded).toHaveProperty('ok')
        if ('failure' in encoded) throw new Error(JSON.stringify(encoded.failure))
        expect(encoded.ok.rows).toHaveLength(count + 1)
        expect(encoded.ok.rows[0]?.kind).toBe('batch')
        expect(encoded.ok.rows.length).toBeLessThanOrEqual(EXECUTION_BATCH_MAX_FACTS)
      } else {
        expect(encoded).toEqual({
          failure: { kind: 'too-many', facts: count, limit: EXECUTION_BATCH_MAX_FACTS - 1 },
        })
      }
    }
  })

  it('a batch with more than BATCH_MAX_FACTS facts is refused by encode and by decide', () => {
    const { log } = scene(random(9), { rounds: 1, executions: 1 })
    const batch = log[0]!
    const many: FactBody[] = Array.from({ length: BATCH_MAX_FACTS + 1 }, (_, index) => ({
      kind: 'ack.through',
      sequence: index + 1,
    }))
    expect(encodeBatch(scope, batch.pub, 0, { ...batch, facts: many })).toEqual({
      failure: { kind: 'too-many', facts: BATCH_MAX_FACTS + 1, limit: BATCH_MAX_FACTS },
    })
    const view = foldAll(log)
    expect(batchOf(view.executions.get(batch.execution)!, batch.envelope, many)).toEqual({
      kind: 'too-many',
      facts: BATCH_MAX_FACTS + 1,
      limit: BATCH_MAX_FACTS,
    })
  })

  it('a fact that carries a content member (role, content, messages, system) is refused as invalid', () => {
    const { log } = scene(random(9), { rounds: 1, executions: 1 })
    const batch = log[0]!
    const leaked = {
      kind: 'passage.declared',
      passage: 'p',
      subject: { role: 'assistant', content: 'leaked' },
      declared: evidence('leak'),
    } as unknown as FactBody
    const encoded = encodeBatch(scope, batch.pub, 0, { ...batch, facts: [leaked] })
    expect(encoded).toEqual({
      failure: { kind: 'invalid', field: 'facts[0].subject.role', reason: 'content' },
    })
  })
})

describe('P3 bounded commit: a batch carries this step alone', () => {
  it('no fact key repeats across a log (every fact is written once)', () => {
    forAll('P3-keys', {
      runs: 40,
      generate: rng => scene(rng),
      check: ({ log }) => {
        const seen = new Set<string>()
        for (const batch of log)
          for (const fact of batch.facts) {
            const key = `${batch.execution}/${factKey(fact)}`
            if (seen.has(key)) return `${key} repeats`
            seen.add(key)
          }
        return null
      },
    })
  })

  it('the intend batch of the 20th round is no larger than the 2nd round plus a constant', () => {
    const { rounds, executions } = scene(random(21), { rounds: 20, executions: 1, finish: false })
    const intends = rounds.get(executions[0]!)!
    expect(batchBytes(intends[19]!)).toBeLessThanOrEqual(batchBytes(intends[1]!) + 64)
  })

  it('the terminal batches are constant in the number of tool calls; the steps append the obligations', () => {
    const small = scene(random(31), { rounds: 4, executions: 1, finish: true })
    const large = scene(random(31), { rounds: 16, executions: 1, finish: true })
    const smallFinish = small.finishes.get(small.executions[0]!)!
    const largeFinish = large.finishes.get(large.executions[0]!)!
    const slack = 16
    expect(batchBytes(largeFinish.ended)).toBeLessThanOrEqual(batchBytes(smallFinish.ended) + slack)
    expect(batchBytes(largeFinish.candidate)).toBeLessThanOrEqual(
      batchBytes(smallFinish.candidate) + slack,
    )
    expect(batchBytes(largeFinish.obligations)).toBeLessThanOrEqual(
      batchBytes(smallFinish.obligations) + slack,
    )
    const perItem = 512
    const items = (log: readonly PublishedBatch[]) =>
      log.flatMap(batch => batch.facts.filter(fact => fact.kind === 'finish.obligation'))
    expect(items(large.log).length).toBeGreaterThan(items(small.log).length)
    for (const fact of items(large.log)) expect(bytesOf(fact)).toBeLessThanOrEqual(perItem)
    expect(bytesOfBatches(large.log)).toBeLessThanOrEqual(bytesOfBatches(small.log) * 5)
  })
})

describe('an unchanged commit appends the envelope alone', () => {
  it('an envelope-only batch advances no revision, is indexed, and answers the revision at its time', () => {
    forAll('envelope-only', {
      runs: 40,
      generate: rng => scene(rng),
      check: ({ log }) => {
        const index = itemStore()
        const at = new Map<string, number>()
        for (const batch of log) {
          const before = index.view.executions.get(batch.execution)?.revision ?? 0
          index.land(batch)
          if (batch.facts.length > 0) continue
          const after = index.view.executions.get(batch.execution)!.revision
          if (after !== before) return 'an envelope-only batch advanced the revision'
          if (index.item(batch.execution, 'op', batch.envelope.op) === undefined)
            return 'not indexed'
          const encoded = encodeBatch(scope, batch.pub, 0, batch)
          if ('failure' in encoded || encoded.ok.rows.length !== 1) return 'not one row'
          if (batchBytes(batch) > BATCH_OVERHEAD_BYTES) return 'not a small constant'
          at.set(batch.envelope.op, before)
        }
        for (const batch of log)
          if (batch.facts.length === 0) {
            const derived = answer(mint, index.view, batch)
            if (
              derived.kind !== 'receipt' ||
              Number(derived.receipt.revision) !== at.get(batch.envelope.op)
            )
              return 'the answer of an envelope-only batch moved with later batches'
          }
        return null
      },
    })
  })

  it('decide builds the envelope-only batch for a command without a new fact; dropping it would leave query unknown', () => {
    const { log } = scene(random(43), { rounds: 1, executions: 1, finish: false })
    const view = foldAll(log)
    const execution = view.executions.get(log[0]!.execution)!
    const envelope = {
      op: 'exec-1/op/900/commit' as never,
      digest: 'd',
      rev: 0,
      gen: '1',
      kinds: [] as never[],
    }
    const built = batchOf(execution, envelope, [])
    expect(built).toEqual({ execution: execution.execution, envelope, facts: [] })
    const appended = foldItems(view, {
      ...(built as { execution: never; envelope: never; facts: never }),
      pub: log.length + 1,
    })
    expect(appended.changes).toContainEqual(
      expect.objectContaining({ family: 'op', item: envelope.op, change: 'opened' }),
    )
    expect(appended.view.executions.get(execution.execution)!.revision).toBe(execution.revision)
  })
})

describe('exclusion is a fact of the log', () => {
  it('an excluded operation answers excluded and its write is refused', () => {
    forAll('excluded', {
      runs: 40,
      generate: rng => scene(rng),
      check: ({ log }) => {
        const view = foldAll(log)
        for (const batch of log)
          for (const fact of batch.facts) {
            if (fact.kind !== 'op.excluded') continue
            if (!view.executions.get(batch.execution)!.excluded.has(fact.operation))
              return 'exclusion not folded'
            const execution = view.executions.get(batch.execution)!
            const refused = batchOf(execution, { ...batch.envelope, op: fact.operation }, [])
            if (!('kind' in refused) || refused.kind !== 'excluded')
              return 'an excluded operation wrote again'
          }
        return null
      },
    })
  })
})

// What a log opened in a family that closes at birth, in order: only the item changes hold it.
function openedOfLog<T>(log: readonly PublishedBatch[], execution: string, family: string): T[] {
  let view = emptySessionView()
  const opened: T[] = []
  for (const batch of log) {
    const landed = foldItems(view, batch)
    view = landed.view
    if (batch.execution !== execution) continue
    for (const change of landed.changes)
      if (change.family === family && change.change === 'opened') opened.push(change.body as T)
  }
  return opened
}

const eventsOfLog = (log: readonly PublishedBatch[], execution: string) =>
  openedOfLog<EventView>(log, execution, 'event')

describe('the Tool start fence is a fact and an entry event', () => {
  it('fence.started opens a fence that closes at birth, projects an entry event and survives the rows', () => {
    const { log } = scene(random(48), { rounds: 3, executions: 1, finish: false })
    const view = foldAll(log)
    const execution = view.executions.get(log[0]!.execution)!
    const fences = openedOfLog<{ pub: number }>(log, log[0]!.execution, 'fence')
    expect(fences.length).toBeGreaterThan(0)
    expect(execution.fences).toEqual([])
    const emitted = eventsOfLog(log, log[0]!.execution)
    expect(execution.emitted).toBe(emitted.length)
    for (const fence of fences) {
      const event = emitted.find(item => item.pub === fence.pub)
      expect(event?.kind).toBe('entry')
      expect(event?.fact.kind).toBe('fence.started')
    }
    const decoded = decodeRows(rowsOf(log))
    expect('ok' in decoded && viewDigest(foldAll(decoded.ok))).toBe(viewDigest(view))
    const batch = log.find(item => item.facts.some(fact => fact.kind === 'fence.started'))!
    expect(answer(mint, view, batch).kind).toBe('receipt')
  })
})

describe('an open batch carries the attachment that names its Authority', () => {
  it('every exec.opened travels with an exec.attached, and the generation is set from it', () => {
    forAll('open-attached', {
      runs: 40,
      generate: rng => scene(rng),
      check: ({ log }) => {
        let view = emptySessionView()
        for (const batch of log) {
          view = fold(view, batch)
          const opened = batch.facts.find(fact => fact.kind === 'exec.opened')
          if (opened === undefined) continue
          const attached = batch.facts.find(fact => fact.kind === 'exec.attached')
          if (attached?.kind !== 'exec.attached') return 'an open without its attachment'
          const execution = view.executions.get(batch.execution)!
          if (execution.gen !== attached.authority.generation) return 'generation not from the open'
          if (answer(mint, view, batch).kind !== 'authority')
            return 'open does not answer the Authority'
        }
        return null
      },
    })
  })

  it('negative control: decide refuses an open without its attachment', () => {
    const { log } = scene(random(53), { rounds: 1, executions: 1, finish: false })
    const open = log[0]!
    const empty = emptyExecutionView(open.execution)
    const withoutAttachment = open.facts.filter(fact => fact.kind !== 'exec.attached')
    expect(batchOf(empty, open.envelope, withoutAttachment)).toEqual({
      kind: 'incomplete',
      reason: 'open-without-attachment',
    })
    expect(batchOf(empty, open.envelope, open.facts)).toEqual({
      execution: open.execution,
      envelope: open.envelope,
      facts: open.facts,
    })
  })
})

const SCHEMA = { owner: 'laws', name: 'tool-account', revision: '1', digest: 'laws:tool-account' }

// Tool calls issued one by one, each answered with the account Tool delivered.
async function withToolCalls(name: string, calls: number) {
  const s = await journalScene(name)
  ok(await handed(s))
  await take(s)
  for (let index = 0; index < calls; index += 1) {
    const tool = toolCall(s.access.tenant, `call-${index}`)
    await issue(s, `intent-${index}`, [tool.pending])
    const { material: _material, ...entry } = tool.entry
    ok(
      await s.view.received.commit({
        ...s.access,
        execution: s.execution,
        operation: journalOperation(`receive-${index}`),
        entry,
        material: {
          kind: 'facts' as const,
          schema: SCHEMA,
          value: { kind: 'string' as const, value: `complete Tool account ${index}` },
        },
      }),
    )
    ok(await feed(s, `fed-${index}`, tool.pending))
  }
  return s
}

async function finished(calls: number) {
  const s = await withToolCalls(`finish-${calls}`, calls)
  ok(await finishLoop(s, 'end'))
  return { log: s.view.controls.facts().log }
}

describe('a control stage the execution already reached projects no second event', () => {
  function controlScene() {
    for (let seed = 1; seed < 400; seed += 1) {
      const { log } = scene(random(seed), { executions: 1, finish: false, rounds: 3 })
      const at = log.findIndex(batch =>
        batch.facts.some(fact => fact.kind === 'control.stage' && fact.step === null),
      )
      if (at >= 0) return { prefix: log.slice(0, at + 1), batch: log[at]! }
    }
    throw new Error('no seed generated a control stage')
  }

  it('repeats nothing for the same stage fact, and one event for a changed state or a step', () => {
    const { prefix, batch } = controlScene()
    const kindsOf = (log: readonly PublishedBatch[]) =>
      eventsOfLog(log, batch.execution).map(event => event.kind)
    const eventsOf = (facts: PublishedBatch['facts']) =>
      kindsOf([...prefix, { ...batch, pub: prefix.length + 1, facts }])
    const before = kindsOf(prefix)
    const stage = batch.facts.find(fact => fact.kind === 'control.stage')!
    if (stage.kind !== 'control.stage') throw new Error('control stage expected')
    expect(eventsOf([stage])).toEqual(before)
    const flipped = stage.state === 'reached' ? 'unresolved' : 'reached'
    expect(eventsOf([{ ...stage, state: flipped }])).toEqual([...before, 'control'])
    expect(eventsOf([{ ...stage, step: 'step-9' as never }])).toEqual([...before, 'control'])
  })
})

describe('no event after the execution ended, as the writer appends none', () => {
  it('a result received after the end folds as kept custody and projects no event', async () => {
    const { log } = await finished(1)
    const received = log.find(batch => batch.facts.some(fact => fact.kind === 'result.received'))
    if (received === undefined) throw new Error('the log has no received result')
    const late: PublishedBatch = { ...received, pub: log.length + 1 }
    const before = foldAll(log)
    const after = foldAll([...log, late])
    const events = after.executions.get(received.execution)?.events ?? []
    expect(events.at(-1)?.kind).toBe('ended')
    expect(events).toEqual(before.executions.get(received.execution)?.events)
  })
})

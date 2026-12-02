import { describe, expect, it } from 'vitest'
import {
  createMemoryAgentJournal,
  createTestAgentDependencies,
  type MemoryExecutionView,
} from '@omne-harness/agent/testing'
import {
  decodeActionId,
  type AgentEvent,
  type DurableEvidence,
  type EventPage,
  type PendingCall,
} from '@omne-harness/agent-contract'
import { sampleStartFence } from '@omne-harness/agent-contract/testing'
import * as toolReferences from '@omne-harness/tool-contract'
import {
  acceptedInput,
  access,
  consumption,
  evidence,
  execution,
  failure,
  instance,
  modelCall,
  newInput,
  ok,
  operation,
  otherTenant,
  producedResult,
  seed,
  seedInput,
  type Journal,
  type Opened,
  withLineage,
} from './journal-support.ts'

type MemoryOptions = Parameters<typeof createMemoryAgentJournal<string>>[0]
type Store = ReturnType<typeof memory>

function memory(options: Partial<MemoryOptions> = {}) {
  return createMemoryAgentJournal<string>({ coordination: 'standalone', ...options })
}

function view(store: Store, id = execution()): MemoryExecutionView {
  const found = store.view(id, access.tenant)
  if (found === undefined) throw new Error(`the execution ${id} is not in the memory Journal`)
  return found
}

function suspend(target: ReturnType<typeof execution>, name: string) {
  return {
    ...access,
    execution: target,
    operation: operation(name),
    command: { kind: 'suspend' as const, reason: evidence(`reason/${name}`) },
  }
}

async function takeover(journal: Journal, opened: Opened, name = 'takeover') {
  return journal.attach({
    ...access,
    execution: opened.execution,
    operation: operation(name),
    instance: instance('instance-2'),
    grant: null,
    recovery: evidence('recovery'),
    takeover: evidence('takeover'),
  })
}

describe('fact 2: idempotence by original operation', () => {
  it('fact 2: submit, control and acknowledge recognize the same input and refuse another one', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)

    const submit = withLineage({
      ...access,
      execution: opened.execution,
      operation: operation('submit-1'),
      value: acceptedInput('input-2'),
    })
    const submitted = ok(await journal.submit(submit))
    expect(ok(await journal.submit(submit))).toEqual(submitted)
    expect(
      failure(await journal.submit(withLineage({ ...submit, value: acceptedInput('input-3') }))),
    ).toEqual({
      kind: 'conflict',
      operation: submit.operation,
    })

    const control = {
      ...access,
      execution: opened.execution,
      operation: operation('control-1'),
      command: { kind: 'suspend', reason: evidence('reason') },
    } as const
    const controlled = ok(await journal.control(control))
    expect(ok(await journal.control(control))).toEqual(controlled)
    expect(
      failure(
        await journal.control({
          ...control,
          command: { kind: 'cancel', reason: evidence('reason') },
        }),
      ),
    ).toEqual({ kind: 'conflict', operation: control.operation })

    const acknowledge = {
      ...access,
      execution: opened.execution,
      operation: operation('ack-1'),
      through: '1',
      receipt: null,
    }
    const acknowledged = ok(await journal.acknowledge(acknowledge))
    expect(ok(await journal.acknowledge(acknowledge))).toEqual(acknowledged)
    expect(
      failure(await journal.acknowledge({ ...acknowledge, receipt: evidence('mine') })),
    ).toEqual({
      kind: 'conflict',
      operation: acknowledge.operation,
    })
  })

  it('fact 2: recordResult and recordControl recognize the same input and refuse another one', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    const record = {
      ...access,
      execution: opened.execution,
      operation: operation('result-1'),
      result: producedResult('c1'),
      consumption: consumption('consumption-1'),
      transfer: { kind: 'none' },
      release: { kind: 'pending' },
    } as const
    const recorded = ok(await journal.recordResult(record))
    expect(ok(await journal.recordResult(record))).toEqual(recorded)
    expect(
      failure(await journal.recordResult({ ...record, consumption: consumption('consumption-2') })),
    ).toEqual({
      kind: 'conflict',
      operation: record.operation,
    })

    ok(
      await journal.control({
        ...access,
        execution: opened.execution,
        operation: operation('cancel-1'),
        command: { kind: 'cancel', reason: evidence('reason') },
      }),
    )
    const stage = {
      ...access,
      execution: opened.execution,
      operation: operation('stage-1'),
      target: operation('cancel-1'),
      stage: 'intent-established',
      state: 'reached',
      source: evidence('intent'),
    } as const
    const staged = ok(await journal.recordControl(stage))
    expect(ok(await journal.recordControl(stage))).toEqual(staged)
    expect(failure(await journal.recordControl({ ...stage, state: 'unresolved' }))).toEqual({
      kind: 'conflict',
      operation: stage.operation,
    })
  })

  it('fact 2: attach and detach refuse the same operation with another input', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    const attach = {
      ...access,
      execution: opened.execution,
      operation: operation('takeover'),
      instance: instance('instance-2'),
      grant: null,
      recovery: evidence('recovery'),
      takeover: evidence('takeover'),
    }
    const taken = ok(await journal.attach(attach))
    expect(failure(await journal.attach({ ...attach, recovery: evidence('other') }))).toEqual({
      kind: 'conflict',
      operation: attach.operation,
    })

    const detach = {
      ...access,
      execution: opened.execution,
      operation: operation('detach'),
      authority: taken.authority,
      reason: evidence('pause'),
    }
    ok(await journal.detach(detach))
    expect(failure(await journal.detach({ ...detach, reason: evidence('other') }))).toEqual({
      kind: 'conflict',
      operation: detach.operation,
    })
  })

  it('fact 2: a stage fact recorded again under a new operation is recognized, not recorded twice', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    ok(
      await journal.control({
        ...access,
        execution: opened.execution,
        operation: operation('cancel'),
        command: { kind: 'cancel', reason: evidence('reason') },
      }),
    )
    const stage = {
      ...access,
      execution: opened.execution,
      operation: operation('stage-old-attachment'),
      target: operation('cancel'),
      stage: 'intent-established',
      state: 'reached',
      source: evidence('intent'),
    } as const
    const first = ok(await journal.recordControl(stage))
    const before = view(store)
    expect(
      ok(await journal.recordControl({ ...stage, operation: operation('stage-new-attachment') })),
    ).toMatchObject({ operation: operation('stage-new-attachment'), revision: first.revision })
    expect(view(store)).toEqual(before)
    expect(
      failure(
        await journal.recordControl({
          ...stage,
          operation: operation('stage-other-source'),
          source: evidence('other'),
        }),
      ),
    ).toEqual({ kind: 'conflict', operation: operation('stage-other-source') })
    const audited = view(store)
    expect(Number(audited.revision)).toBe(Number(before.revision) + 1)
    expect(audited.controls).toEqual(before.controls)
  })
})

describe('fact 3: unknown result', () => {
  it('fact 3: after commit-unknown the original operation queries to one conclusion: committed when the write took effect', async () => {
    const journal = memory()
    const opened = seed(journal)
    const control = suspend(opened.execution, 'step-1')
    journal.failNext('control', { kind: 'commit-unknown', outcome: 'applied' })

    expect(failure(await journal.port.control(control))).toEqual({
      kind: 'commit-unknown',
      operation: control.operation,
    })
    const query = { ...access, execution: opened.execution, operation: control.operation }
    const answer = ok(await journal.port.query(query))
    expect(answer.kind).toBe('committed')
    expect(ok(await journal.port.query(query))).toEqual(answer)
    expect({ kind: 'committed', receipt: ok(await journal.port.control(control)) }).toEqual(answer)
  })

  it('fact 3: after commit-unknown the original operation queries to excluded when the write did not take effect', async () => {
    const journal = memory()
    const opened = seed(journal)
    const before = view(journal)
    const control = suspend(opened.execution, 'step-1')
    journal.failNext('control', { kind: 'commit-unknown', outcome: 'dropped' })

    expect(failure(await journal.port.control(control))).toEqual({
      kind: 'commit-unknown',
      operation: control.operation,
    })
    expect(
      ok(
        await journal.port.query({
          ...access,
          execution: opened.execution,
          operation: control.operation,
        }),
      ).kind,
    ).toBe('excluded')
    expect(view(journal)).toEqual(before)
  })

  it('fact 3: a participant that cannot tell leaves the write pending until it is settled', async () => {
    const journal = memory({
      coordination: 'coordinated',
      coordinator: { grant: () => true, source: () => true },
    })
    const opened = seed(journal)
    const value = { ...acceptedInput('input-2'), source: evidence('source') }
    const submit = withLineage({
      ...access,
      execution: opened.execution,
      operation: operation('joint'),
      value,
    })
    journal.respond('submit', 'fail-unknown')
    expect(failure(await journal.port.submit(submit))).toEqual({
      kind: 'commit-unknown',
      operation: submit.operation,
    })
    const query = { ...access, execution: opened.execution, operation: submit.operation }
    expect(ok(await journal.port.query(query))).toEqual({ kind: 'unknown' })
    expect(view(journal).unresolved).toEqual([submit.operation])

    expect(journal.settle(opened.execution, submit.operation, 'applied')).toBe(true)
    expect(ok(await journal.port.query(query)).kind).toBe('committed')
    const accepted = { ...access, execution: opened.execution, input: value.id }
    expect(ok(await journal.port.inputAcceptance(accepted))?.entry).toEqual(
      submit.lineage.original.entry,
    )
  })

  it('fact 3: an unknown write whose answer saved nothing queries to excluded', async () => {
    const journal = memory()
    const opened = seed(journal)
    const nowhere = {
      ...access,
      execution: opened.execution,
      command: { kind: 'interrupt-model', call: modelCall('nowhere'), reason: evidence('r') },
    } as const
    const pending = { ...nowhere, operation: operation('interrupt-pending') }
    journal.failNext('control', { kind: 'commit-unknown', outcome: 'pending' })
    failure(await journal.port.control(pending))
    expect(journal.settle(opened.execution, pending.operation, 'applied')).toBe(true)
    expect(
      ok(
        await journal.port.query({
          ...access,
          execution: opened.execution,
          operation: pending.operation,
        }),
      ).kind,
    ).toBe('excluded')

    const applied = { ...nowhere, operation: operation('interrupt-applied') }
    journal.failNext('control', { kind: 'commit-unknown', outcome: 'applied' })
    failure(await journal.port.control(applied))
    expect(
      ok(
        await journal.port.query({
          ...access,
          execution: opened.execution,
          operation: applied.operation,
        }),
      ).kind,
    ).toBe('excluded')
    expect(view(journal).unresolved).toEqual([])
  })
})

describe('fact 4: four conclusions of query', () => {
  it('fact 4: committed carries the original receipt, unknown draws no conclusion, excluded carries evidence', async () => {
    const journal = memory()
    const opened = seed(journal)
    const query = (name: string) =>
      journal.port.query({ ...access, execution: opened.execution, operation: operation(name) })

    expect(ok(await query('open-exec-1'))).toEqual({ kind: 'committed', receipt: opened.receipt })

    journal.failNext('submit', { kind: 'commit-unknown', outcome: 'pending' })
    failure(
      await journal.port.submit(
        withLineage({
          ...access,
          execution: opened.execution,
          operation: operation('pending'),
          value: acceptedInput('input-2'),
        }),
      ),
    )
    expect(ok(await query('pending'))).toEqual({ kind: 'unknown' })

    journal.failNext('submit', { kind: 'commit-unknown', outcome: 'dropped' })
    failure(
      await journal.port.submit(
        withLineage({
          ...access,
          execution: opened.execution,
          operation: operation('dropped'),
          value: acceptedInput('input-3'),
        }),
      ),
    )
    const excluded = ok(await query('dropped'))
    expect(excluded.kind).toBe('excluded')
    expect(excluded).toHaveProperty('evidence.owner')
  })

  it('fact 4: an operation that the Journal never saw is unknown, not excluded', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    expect(
      ok(
        await journal.query({
          ...access,
          execution: opened.execution,
          operation: operation('never'),
        }),
      ),
    ).toEqual({
      kind: 'unknown',
    })
  })

  it('fact 4: excluded also excludes a late commit of the original write', async () => {
    const journal = memory()
    const opened = seed(journal)
    const control = suspend(opened.execution, 'step-1')
    journal.failNext('control', { kind: 'commit-unknown', outcome: 'pending' })
    failure(await journal.port.control(control))

    expect(journal.settle(opened.execution, control.operation, 'dropped')).toBe(true)
    expect(journal.settle(opened.execution, control.operation, 'applied')).toBe(false)
    expect(
      ok(
        await journal.port.query({
          ...access,
          execution: opened.execution,
          operation: control.operation,
        }),
      ).kind,
    ).toBe('excluded')
    expect(view(journal).revision).toBe(opened.receipt.revision)
  })
})

describe('fact 5: fence', () => {
  it('fact 5: an accepted but undecided operation is listed and queryable, and attach fences it out', async () => {
    const journal = memory()
    const opened = seed(journal)
    const control = suspend(opened.execution, 'late')
    journal.failNext('control', { kind: 'commit-unknown', outcome: 'pending' })
    failure(await journal.port.control(control))
    const query = { ...access, execution: opened.execution, operation: control.operation }

    expect(view(journal).unresolved).toEqual([control.operation])
    expect(ok(await journal.port.query(query))).toEqual({ kind: 'unknown' })

    ok(await takeover(journal.port, opened))
    expect(view(journal).unresolved).toEqual([])
    expect(ok(await journal.port.query(query)).kind).toBe('excluded')
    expect(journal.settle(opened.execution, control.operation, 'applied')).toBe(false)
  })

  it('fact 5: after attach the old attachment gets stale-advance from detach', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    const taken = ok(await takeover(journal, opened))
    expect(view(store).executionAttachment).toEqual(taken.authority)

    expect(
      failure(
        await journal.detach({
          ...access,
          execution: opened.execution,
          operation: operation('old-detach'),
          authority: opened.authority,
          reason: evidence('reason'),
        }),
      ),
    ).toEqual({ kind: 'stale-advance' })
  })

  it('fact 5: attach on an active attachment without a takeover evidence returns changed', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    const before = view(store)
    expect(
      failure(
        await journal.attach({
          ...access,
          execution: opened.execution,
          operation: operation('resume'),
          instance: instance('instance-2'),
          grant: null,
          recovery: evidence('recovery'),
          takeover: null,
        }),
      ),
    ).toEqual({ kind: 'changed' })
    expect(view(store)).toEqual(before)
  })

  it('fact 5: detach suspends the execution, and a later attach recovers without a takeover evidence', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    const detach = {
      ...access,
      execution: opened.execution,
      operation: operation('detach'),
      authority: opened.authority,
      reason: evidence('pause'),
    }
    const handoff = ok(await journal.detach(detach))
    expect(view(store).state).toEqual({ kind: 'suspended', handoff })
    expect(ok(await journal.detach({ ...detach, operation: operation('detach-again') }))).toEqual(
      handoff,
    )

    const resumed = ok(
      await journal.attach({
        ...access,
        execution: opened.execution,
        operation: operation('resume'),
        instance: instance('instance-2'),
        grant: null,
        recovery: evidence('recovery'),
        takeover: null,
      }),
    )
    const after = view(store)
    expect(after.state).toEqual({ kind: 'reconciling' })
    expect(after.executionAttachment).toEqual(resumed.authority)
  })

  it('fact 5: attach fences out a write whose participant could not tell', async () => {
    const journal = memory({
      coordination: 'coordinated',
      coordinator: { grant: () => true, source: () => true },
    })
    const opened = seed(journal)
    const value = { ...acceptedInput('input-2'), source: evidence('source') }
    const submit = withLineage({
      ...access,
      execution: opened.execution,
      operation: operation('joint'),
      value,
    })
    journal.respond('submit', 'fail-unknown')
    failure(await journal.port.submit(submit))
    ok(
      await journal.port.attach({
        ...access,
        execution: opened.execution,
        operation: operation('takeover'),
        instance: instance('instance-2'),
        grant: evidence('grant'),
        recovery: evidence('recovery'),
        takeover: evidence('takeover'),
      }),
    )
    expect(
      ok(
        await journal.port.query({
          ...access,
          execution: opened.execution,
          operation: submit.operation,
        }),
      ).kind,
    ).toBe('excluded')
    expect(journal.settle(opened.execution, submit.operation, 'applied')).toBe(false)
    expect(
      ok(
        await journal.port.inputAcceptance({
          ...access,
          execution: opened.execution,
          input: value.id,
        }),
      ),
    ).toBeNull()
  })
})

describe('fact 6: revision', () => {
  it('fact 6: the revision increases with every write of a new fact and is never reused', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    const seen = [opened.receipt.revision]
    for (const name of ['a', 'b', 'c']) {
      const receipt = ok(await journal.control(suspend(opened.execution, name)))
      seen.push(receipt.revision)
    }
    const taken = ok(await takeover(journal, opened))
    seen.push(taken.receipt.revision)
    const numbers = seen.map(Number)
    expect(numbers).toEqual([...numbers].sort((left, right) => left - right))
    expect(new Set(seen).size).toBe(seen.length)
  })
})

describe('fact 7: event sequence and cursor', () => {
  it('fact 7: events are numbered from 1 without gaps, and read pages by after, next and caughtUp', async () => {
    const store = memory({ readLimit: 2 })
    const journal = store.port
    const opened = seed(store)
    for (const name of ['e1', 'e2', 'e3'])
      ok(await journal.control(suspend(opened.execution, name)))
    const read = (after: string | null, limit = 2) =>
      journal.output.read({ ...access, execution: opened.execution, after, limit })

    const first = ok(await read(null))
    expect(first).toEqual(ok(await read('0')))
    if (first.kind !== 'page') throw new Error('expected a page')
    expect(first.events.map(event => event.sequence)).toEqual(['1', '2'])
    expect(first).toMatchObject({ next: '2', caughtUp: false })
    expect(ok(await read('2'))).toMatchObject({ kind: 'page', next: '3', caughtUp: true })
    expect(ok(await read('3'))).toEqual({ kind: 'page', events: [], next: '3', caughtUp: true })
    expect(failure(await read('4')).kind).toBe('invalid')
    expect(failure(await read(null, 3)).kind).toBe('invalid')
  })

  it('fact 7: a dropped prefix reads as a gap, not as an empty page', async () => {
    const journal = memory()
    const opened = seed(journal)
    for (const name of ['e1', 'e2']) ok(await journal.port.control(suspend(opened.execution, name)))
    ok(
      await journal.port.acknowledge({
        ...access,
        execution: opened.execution,
        operation: operation('ack'),
        through: '1',
        receipt: null,
      }),
    )
    expect(journal.applyRetention(opened.execution)).toBe(1)

    const gap = ok(
      await journal.port.output.read({
        ...access,
        execution: opened.execution,
        after: null,
        limit: 10,
      }),
    )
    expect(gap).toMatchObject({ kind: 'gap', retainedFrom: '2' })
    expect(
      ok(
        await journal.port.output.read({
          ...access,
          execution: opened.execution,
          after: '1',
          limit: 10,
        }),
      ),
    ).toMatchObject({
      kind: 'page',
      next: '2',
    })
  })

  it('fact 7: acknowledgement accepts only a monotone prefix of the emitted events', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    for (const name of ['e1', 'e2']) ok(await journal.control(suspend(opened.execution, name)))
    const acknowledge = (name: string, through: string) =>
      journal.acknowledge({
        ...access,
        execution: opened.execution,
        operation: operation(name),
        through,
        receipt: null,
      })

    ok(await acknowledge('ack-2', '2'))
    ok(await acknowledge('ack-1', '1'))
    expect(view(store).output).toEqual({
      emittedThrough: '2',
      acknowledgedThrough: '2',
    })
    expect(failure(await acknowledge('ack-3', '3')).kind).toBe('invalid')
  })

  it('fact 7: events delivers committed pages and ends after the ended event', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    const signal = new AbortController().signal
    const pages: string[][] = []
    const reading = (async () => {
      for await (const page of journal.output.events({
        ...access,
        execution: opened.execution,
        after: null,
        signal,
      })) {
        const value = ok(page)
        if (value.kind === 'page') pages.push(value.events.map(event => event.body.kind))
      }
    })()
    ok(await journal.control(suspend(opened.execution, 'events')))
    expect(store.end(opened.execution, { kind: 'complete' })).toBeDefined()
    await reading
    expect(pages.flat()).toEqual(['control', 'ended'])
  })
})

describe('fact 8: inputs', () => {
  it('fact 8: one watermark returns one batch with the content saved at acceptance', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    ok(
      await journal.submit(
        withLineage({
          ...access,
          execution: opened.execution,
          operation: operation('submit'),
          value: acceptedInput('input-2', 'second'),
        }),
      ),
    )
    const watermark = view(store).inputWatermark

    const first = ok(await journal.inputs({ ...access, execution: opened.execution, watermark }))
    ok(
      await journal.submit(
        withLineage({
          ...access,
          execution: opened.execution,
          operation: operation('submit-3'),
          value: acceptedInput('input-3'),
        }),
      ),
    )
    const second = ok(await journal.inputs({ ...access, execution: opened.execution, watermark }))

    expect(second).toEqual(first)
    expect(first.batch.ordered).toEqual([acceptedInput('input-1').id, acceptedInput('input-2').id])
    expect(first.messages).toEqual([
      acceptedInput('input-1').content,
      acceptedInput('input-2', 'second').content,
    ])
  })

  it('fact 8: the same input identity with other content is a conflict, and with the same content the original acceptance', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    const value = acceptedInput('input-2', 'second')
    const lineage = newInput(opened.execution, operation('submit-a'), value)
    ok(
      await journal.submit(
        withLineage({
          ...access,
          execution: opened.execution,
          operation: operation('submit-a'),
          value,
          lineage,
        }),
      ),
    )
    ok(
      await journal.submit(
        withLineage({
          ...access,
          execution: opened.execution,
          operation: operation('submit-b'),
          value,
          lineage: { kind: 'recognize-input', original: lineage.original },
        }),
      ),
    )
    expect(
      failure(
        await journal.submit(
          withLineage({
            ...access,
            execution: opened.execution,
            operation: operation('submit-c'),
            value: acceptedInput('input-2', 'changed'),
          }),
        ),
      ),
    ).toEqual({ kind: 'conflict', operation: operation('submit-c') })
    const watermark = view(store).inputWatermark
    expect(
      ok(await journal.inputs({ ...access, execution: opened.execution, watermark })).batch.ordered,
    ).toHaveLength(2)
  })
  it('fact 8: the inputs a seed carries answer their invoke acceptance by identity', async () => {
    const store = memory()
    const opened = seed(store)
    const input = { ...access, execution: opened.execution, input: acceptedInput('input-1').id }
    expect(ok(await store.port.inputAcceptance(input))?.entry).toMatchObject({
      kind: 'invoke',
      operation: operation('open-exec-1'),
    })
  })
})

describe('fact 9: binding declaration', () => {
  it('fact 9: the declared participants do not change after construction', () => {
    const declared: ('message' | 'custody')[] = ['message']
    const journal = memory({ participants: declared })
    declared.push('custody')
    expect([...journal.port.capabilities.participants]).toEqual(['message'])
    expect(journal.port.capabilities.participants.has('custody')).toBe(false)
  })
})

describe('Q2: the coordination mode of the binding (SPEC 提交参加者协议)', () => {
  const coordinated = (hooks: Partial<NonNullable<MemoryOptions['coordinator']>> = {}) =>
    memory({
      coordination: 'coordinated',
      coordinator: { grant: () => true, source: () => true, ...hooks },
    })
  const seedSourced = (journal: Store) =>
    journal.seed(
      seedInput({
        ...access,
        execution: execution(),
        operation: operation('open-exec-1'),
        grant: evidence('grant'),
        initial: [{ ...acceptedInput('input-1'), source: evidence('source') }],
      }),
    )

  it('standalone: a non-null grant or input source is unsupported before any write', async () => {
    const journal = memory()
    const opened = seed(journal)
    const before = view(journal)
    expect(
      failure(
        await journal.port.submit(
          withLineage({
            ...access,
            execution: opened.execution,
            operation: operation('submit'),
            value: { ...acceptedInput('input-2'), source: evidence('source') },
          }),
        ),
      ),
    ).toEqual({ kind: 'unsupported' })
    expect(
      failure(
        await journal.port.attach({
          ...access,
          execution: opened.execution,
          operation: operation('attach'),
          instance: instance('instance-2'),
          grant: evidence('grant'),
          recovery: evidence('recovery'),
          takeover: evidence('takeover'),
        }),
      ),
    ).toEqual({ kind: 'unsupported' })
    expect(view(journal)).toEqual(before)
    expect(
      ok(
        await journal.port.query({
          ...access,
          execution: opened.execution,
          operation: operation('submit'),
        }),
      ),
    ).toEqual({ kind: 'unknown' })
    expect(journal.port.capabilities.coordination).toBe('standalone')
  })

  it('coordinated: attach without a grant is denied; the coordinator checks the grant in the same commit', async () => {
    const journal = coordinated()
    expect(journal.port.capabilities.coordination).toBe('coordinated')
    seedSourced(journal)
    const attach = {
      ...access,
      execution: execution(),
      operation: operation('attach'),
      instance: instance('instance-2'),
      grant: null as DurableEvidence | null,
      recovery: evidence('recovery'),
      takeover: evidence('takeover'),
    }
    expect(failure(await journal.port.attach(attach))).toEqual({ kind: 'denied', action: 'attach' })
    journal.respond('attach', 'conflict')
    expect(failure(await journal.port.attach({ ...attach, grant: evidence('grant-2') }))).toEqual({
      kind: 'denied',
      action: 'attach',
    })
    const refusing = coordinated({ grant: () => false })
    seedSourced(refusing)
    expect(failure(await refusing.port.attach({ ...attach, grant: evidence('grant-2') }))).toEqual({
      kind: 'denied',
      action: 'attach',
    })
    expect(
      ok(await journal.port.attach({ ...attach, grant: evidence('grant-2') })).receipt.state,
    ).toBe('applied')
  })

  it('coordinated: submit checks the external source in the same commit; a null source is denied', async () => {
    const journal = coordinated()
    const opened = seedSourced(journal)
    const submit = withLineage({
      ...access,
      execution: execution(),
      operation: operation('submit'),
      value: acceptedInput('input-2'),
    })
    expect(failure(await journal.port.submit(submit))).toEqual({ kind: 'denied', action: 'submit' })
    const { lineage: _lineage, ...plain } = submit
    const sourced = withLineage({
      ...plain,
      value: { ...plain.value, source: evidence('source-2') },
    })
    journal.respond('submit', 'conflict')
    expect(failure(await journal.port.submit(sourced))).toEqual({
      kind: 'denied',
      action: 'submit',
    })
    journal.respond('submit', 'fail')
    expect(failure(await journal.port.submit(sourced)).kind).toBe('unavailable')
    journal.respond('submit', 'unsupported')
    expect(failure(await journal.port.submit(sourced))).toEqual({ kind: 'unsupported' })
    expect(view(journal).revision).toBe(opened.receipt.revision)
    expect(ok(await journal.port.submit(sourced)).state).toBe('accepted')
  })

  it('coordinated: attach on an ended execution returns terminal before the coordinator is asked', async () => {
    let asked = 0
    const journal = coordinated({
      grant: () => {
        asked += 1
        return true
      },
    })
    seedSourced(journal)
    expect(journal.end(execution(), { kind: 'complete' })).toBeDefined()
    const before = asked
    expect(
      failure(
        await journal.port.attach({
          ...access,
          execution: execution(),
          operation: operation('attach-after-end'),
          instance: instance('instance-2'),
          grant: null,
          recovery: evidence('recovery'),
          takeover: evidence('takeover'),
        }),
      ),
    ).toEqual({ kind: 'terminal' })
    expect(asked).toBe(before)
  })
})

describe('fact 10: no write of the AgentJournal half ends an execution', () => {
  it('fact 10: recordResult, control, recordControl and detach leave the execution not ended', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    ok(
      await journal.recordResult({
        ...access,
        execution: opened.execution,
        operation: operation('result'),
        result: producedResult('c1'),
        consumption: consumption('k1'),
        transfer: { kind: 'none' },
        release: { kind: 'pending' },
      }),
    )
    ok(
      await journal.control({
        ...access,
        execution: opened.execution,
        operation: operation('cancel'),
        command: { kind: 'cancel', reason: evidence('reason') },
      }),
    )
    ok(
      await journal.recordControl({
        ...access,
        execution: opened.execution,
        operation: operation('stage'),
        target: operation('cancel'),
        stage: 'qualification-revoked',
        state: 'reached',
        source: evidence('revoked'),
      }),
    )
    ok(
      await journal.detach({
        ...access,
        execution: opened.execution,
        operation: operation('detach'),
        authority: opened.authority,
        reason: evidence('reason'),
      }),
    )
    expect(view(store).state.kind).toBe('suspended')
  })

  it('fact 10: no event follows the ended event; a later stage fact is recorded without one', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    ok(
      await journal.control({
        ...access,
        execution: opened.execution,
        operation: operation('cancel'),
        command: { kind: 'cancel', reason: evidence('reason') },
      }),
    )
    ok(
      await journal.recordControl({
        ...access,
        execution: opened.execution,
        operation: operation('intent'),
        target: operation('cancel'),
        stage: 'intent-established',
        state: 'reached',
        source: evidence('intent'),
      }),
    )
    expect(
      store.end(opened.execution, { kind: 'cancelled', cause: evidence('cancel') }),
    ).toBeDefined()
    ok(
      await journal.recordControl({
        ...access,
        execution: opened.execution,
        operation: operation('stopped'),
        target: operation('cancel'),
        stage: 'physically-stopped',
        state: 'reached',
        source: evidence('stopped'),
      }),
    )
    const after = view(store)
    expect(after.controls[0]?.stages['physically-stopped']).toEqual({
      state: 'reached',
      source: evidence('stopped'),
    })
    const page = ok(
      await journal.output.read({
        ...access,
        execution: opened.execution,
        after: null,
        limit: 100,
      }),
    )
    if (page.kind !== 'page') throw new Error('expected a page')
    expect(page.events.at(-1)?.body.kind).toBe('ended')
    expect(page.events.filter(event => event.body.kind === 'ended')).toHaveLength(1)
  })
})

describe('fact 11: result responsibility', () => {
  it("fact 11: recordResult needs no attachment, works after ended and leaves the execution's progress alone", async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    expect(store.end(opened.execution, { kind: 'complete' })).toBeDefined()
    const before = view(store)
    const result = producedResult('late')
    ok(
      await journal.recordResult({
        ...access,
        execution: opened.execution,
        operation: operation('late-result'),
        result,
        consumption: consumption('k1'),
        transfer: {
          kind: 'processed',
          result,
          consumption: consumption('k1'),
          completion: evidence('done'),
        },
        release: { kind: 'confirmed', receipt: evidence('producer-ack') },
      }),
    )
    const after = view(store)
    expect(after.state).toEqual(before.state)
    expect(after.effects).toEqual(before.effects)
    expect(after.results).toEqual([
      {
        result,
        consumption: consumption('k1'),
        custody: null,
        completion: evidence('done'),
        release: { kind: 'confirmed', receipt: evidence('producer-ack') },
      },
    ])
  })

  it('fact 11: a transfer for another result or consumption, and a confirmed release without custody or completion, are refused', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    const result = producedResult('c1')
    const base = {
      ...access,
      execution: opened.execution,
      result,
      consumption: consumption('k1'),
    }
    expect(
      failure(
        await journal.recordResult({
          ...base,
          operation: operation('other-result'),
          transfer: {
            kind: 'custody',
            result: producedResult('c2'),
            consumption: consumption('k1'),
            retained: evidence('kept'),
          },
          release: { kind: 'pending' },
        }),
      ).kind,
    ).toBe('conflict')
    expect(
      failure(
        await journal.recordResult({
          ...base,
          operation: operation('confirmed-alone'),
          transfer: { kind: 'none' },
          release: { kind: 'confirmed', receipt: evidence('ack') },
        }),
      ).kind,
    ).toBe('conflict')
    expect(view(store).results).toEqual([])
  })
})

describe('fact 14: denied', () => {
  it('fact 14: attach denies a grant that fails its check and writes nothing', async () => {
    const store = memory({
      coordination: 'coordinated',
      coordinator: { grant: input => input.grant.record === 'good', source: () => true },
    })
    const journal = store.port
    const opened = store.seed(
      seedInput({
        ...access,
        execution: execution(),
        operation: operation('open'),
        instance: instance(),
        grant: evidence('good'),
        initial: [{ ...acceptedInput('input-1'), source: evidence('source') }],
      }),
    )
    const before = view(store)
    expect(
      failure(
        await journal.attach({
          ...access,
          execution: execution(),
          operation: operation('attach'),
          instance: instance('instance-2'),
          grant: evidence('bad'),
          recovery: evidence('recovery'),
          takeover: evidence('takeover'),
        }),
      ).kind,
    ).toBe('denied')
    expect(view(store)).toEqual(before)
    expect(opened.authority.generation).toBe('1')
  })

  it('fact 14: recordResult denies a caller that is not the custodian', async () => {
    const store = memory({ custodian: () => false })
    const journal = store.port
    const opened = seed(store)
    const before = view(store)
    expect(
      failure(
        await journal.recordResult({
          ...access,
          execution: opened.execution,
          operation: operation('result'),
          result: producedResult('c1'),
          consumption: consumption('k1'),
          transfer: { kind: 'none' },
          release: { kind: 'pending' },
        }),
      ),
    ).toEqual({ kind: 'denied', action: 'recordResult' })
    expect(view(store)).toEqual(before)
  })

  it('fact 14: another tenant is denied without telling whether the execution exists', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    const read = (id: ReturnType<typeof execution>) =>
      journal.output.read({ ...otherTenant, execution: id, after: null, limit: 10 })
    expect(failure(await read(opened.execution))).toEqual(failure(await read(execution('missing'))))
    expect(
      failure(
        await journal.submit(
          withLineage({
            ...otherTenant,
            execution: opened.execution,
            operation: operation('s'),
            value: acceptedInput('x'),
          }),
        ),
      ).kind,
    ).toBe('denied')
  })

  it('fact 14: query answers another tenant the same for an existing and a missing execution, and its own tenant a pending write', async () => {
    const journal = memory()
    const opened = seed(journal)
    const existing = await journal.port.query({
      ...otherTenant,
      execution: opened.execution,
      operation: operation('x'),
    })
    const missing = await journal.port.query({
      ...otherTenant,
      execution: execution('missing'),
      operation: operation('x'),
    })
    expect(failure(existing)).toEqual({ kind: 'denied', action: 'query' })
    expect(missing).toEqual(existing)

    journal.failNext('control', { kind: 'commit-unknown', outcome: 'pending' })
    const pending = suspend(opened.execution, 'control-pending')
    failure(await journal.port.control(pending))
    const query = { execution: pending.execution, operation: pending.operation }
    expect(ok(await journal.port.query({ ...access, ...query }))).toEqual({ kind: 'unknown' })
    expect(failure(await journal.port.query({ ...otherTenant, ...query }))).toEqual({
      kind: 'denied',
      action: 'query',
    })
  })

  it('fact 14: a write of another tenant is denied before any scripted fault and never becomes pending', async () => {
    const journal = memory()
    const opened = seed(journal)
    const control = suspend(opened.execution, 'b-control')
    journal.failNext('control', { kind: 'commit-unknown', outcome: 'pending' })
    expect(failure(await journal.port.control({ ...control, ...otherTenant }))).toEqual({
      kind: 'denied',
      action: 'control',
    })
    expect(view(journal).unresolved).toEqual([])
    expect(
      failure(
        await journal.port.query({
          ...otherTenant,
          execution: opened.execution,
          operation: control.operation,
        }),
      ),
    ).toEqual({ kind: 'denied', action: 'query' })
    expect(journal.settle(opened.execution, control.operation, 'applied')).toBe(false)
    ok(await journal.port.control(control))
    expect(view(journal).unresolved).toEqual([])
  })

  it('fact 14: a write with a tenant that legal-identity did not mint is denied and writes nothing', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    const before = view(store)
    expect(
      failure(
        await journal.submit(
          withLineage({
            ...access,
            tenant: { ...access.tenant },
            execution: opened.execution,
            operation: operation('submit'),
            value: acceptedInput('input-2'),
          }),
        ),
      ),
    ).toEqual({
      kind: 'denied',
      action: 'submit',
    })
    expect(view(store)).toEqual(before)
  })
})

describe('fact 15: terminal', () => {
  it('fact 15: after ended, attach and submit return terminal and control only recognizes the end', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    const control = {
      ...access,
      execution: opened.execution,
      operation: operation('interrupt-before-end'),
      command: { kind: 'suspend', reason: evidence('reason') },
    } as const
    const accepted = ok(await journal.control(control))
    expect(store.end(opened.execution, { kind: 'complete' })).toBeDefined()

    expect(failure(await takeover(journal, opened))).toEqual({ kind: 'terminal' })
    expect(
      failure(
        await journal.submit(
          withLineage({
            ...access,
            execution: opened.execution,
            operation: operation('late'),
            value: acceptedInput('input-9'),
          }),
        ),
      ),
    ).toEqual({ kind: 'terminal' })
    expect(
      failure(
        await journal.control({
          ...control,
          operation: operation('cancel-after-end'),
          command: { kind: 'cancel', reason: evidence('r') },
        }),
      ),
    ).toEqual({ kind: 'terminal' })
    expect(ok(await journal.control(control))).toEqual(accepted)
  })
})

describe('fact 16: entry event projection', () => {
  it('fact 16: an entry event carries the same schema as the other events of its execution', async () => {
    const store = memory()
    const { port: journal, provider } = store
    const opened = seed(store)
    ok(await journal.control(suspend(opened.execution, 'before-entry')))
    ok(
      await provider.entries.record({
        ...access,
        execution: opened.execution,
        operation: operation('fence'),
        authority: opened.authority,
        entry: sampleStartFence('fence'),
      }),
    )
    const page = ok(
      await journal.output.read({ ...access, execution: opened.execution, after: null, limit: 10 }),
    )
    if (page.kind !== 'page') throw new Error('expected a page')
    const [control, entry] = page.events
    expect(control?.body.kind).toBe('control')
    expect(entry?.body.kind).toBe('entry')
    expect(entry?.schema).toEqual(control?.schema)
  })
})

describe('facts 6, 7, 9, 11 and 17 as #558 decided them', () => {
  it('fact 6: 五个记录方法每建立一个新事实推进一次 revision，同操作重试认回原回执、不推进', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    const revision = () => Number(view(store).revision)
    const advances = async (write: () => Promise<unknown>) => {
      const before = revision()
      await write()
      const middle = revision()
      await write()
      return [middle - before, revision() - middle]
    }
    const submit = withLineage({
      ...access,
      execution: opened.execution,
      operation: operation('submit'),
      value: acceptedInput('input-2'),
    })
    expect(await advances(() => journal.submit(submit))).toEqual([1, 0])
    const control = {
      ...access,
      execution: opened.execution,
      operation: operation('control'),
      command: { kind: 'cancel', reason: evidence('reason') },
    } as const
    expect(await advances(() => journal.control(control))).toEqual([1, 0])
    const ack = {
      ...access,
      execution: opened.execution,
      operation: operation('ack'),
      through: '1',
      receipt: null,
    }
    expect(await advances(() => journal.acknowledge(ack))).toEqual([1, 0])
    const result = {
      ...access,
      execution: opened.execution,
      operation: operation('result'),
      result: producedResult('c1'),
      consumption: consumption('k1'),
      transfer: {
        kind: 'processed',
        result: producedResult('c1'),
        consumption: consumption('k1'),
        completion: evidence('done'),
      },
      release: { kind: 'pending' },
    } as const
    expect(await advances(() => journal.recordResult(result))).toEqual([1, 0])
    const stage = {
      ...access,
      execution: opened.execution,
      operation: operation('stage'),
      target: operation('control'),
      stage: 'intent-established',
      state: 'reached',
      source: evidence('intent'),
    } as const
    expect(await advances(() => journal.recordControl(stage))).toEqual([1, 0])
  })

  it('fact 9 and 11: standalone 绑定下 recordResult.transfer 的 custody 与 processed 由提供者建立依据', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    expect(journal.capabilities.participants.size).toBe(0)
    const result = producedResult('c1')
    ok(
      await journal.recordResult({
        ...access,
        execution: opened.execution,
        operation: operation('custody'),
        result,
        consumption: consumption('k1'),
        transfer: {
          kind: 'custody',
          result,
          consumption: consumption('k1'),
          retained: evidence('material'),
        },
        release: { kind: 'pending' },
      }),
    )
    expect(view(store).results).toMatchObject([{ custody: evidence('material'), completion: null }])
  })

  it('fact 7: 播种不追加事件，第一个序号属于之后的一次写', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    expect(view(store).output.emittedThrough).toBeNull()
    ok(await journal.control(suspend(opened.execution, 'i0')))
    const page = ok(
      await journal.output.read({ ...access, execution: opened.execution, after: null, limit: 10 }),
    )
    if (page.kind !== 'page') throw new Error('expected a page')
    expect(page.events.map(event => [event.sequence, event.body.kind])).toEqual([['1', 'control']])
  })

  it('fact 17: control 与 recordControl 把阶段事实投影为 control 事件', async () => {
    const store = memory()
    const journal = store.port
    const opened = seed(store)
    ok(
      await journal.control({
        ...access,
        execution: opened.execution,
        operation: operation('cancel'),
        command: { kind: 'cancel', reason: evidence('reason') },
      }),
    )
    ok(
      await journal.recordControl({
        ...access,
        execution: opened.execution,
        operation: operation('intent'),
        target: operation('cancel'),
        stage: 'intent-established',
        state: 'reached',
        source: evidence('intent'),
      }),
    )
    const page = ok(
      await journal.output.read({ ...access, execution: opened.execution, after: null, limit: 10 }),
    )
    if (page.kind !== 'page') throw new Error('expected a page')
    expect(
      page.events.map(event =>
        event.body.kind === 'control' ? [event.body.operation, event.body.stage] : [],
      ),
    ).toEqual([
      [operation('cancel'), 'accepted'],
      [operation('cancel'), 'intent-established'],
    ])
  })
})

describe('scripted read faults', () => {
  it('a scripted read fault returns unavailable once and saves nothing', async () => {
    const journal = memory()
    const opened = seed(journal)
    const query = { ...access, execution: opened.execution, operation: operation('open-exec-1') }
    journal.failNextRead('query')
    expect(failure(await journal.port.query(query)).kind).toBe('unavailable')
    ok(await journal.port.query(query))
  })

  it('a scripted write fault unavailable saves nothing', async () => {
    const journal = memory()
    const opened = seed(journal)
    const before = view(journal)
    journal.failNext('control', { kind: 'unavailable' })
    expect(failure(await journal.port.control(suspend(opened.execution, 'x'))).kind).toBe(
      'unavailable',
    )
    expect(view(journal)).toEqual(before)
  })
})

describe('retained invocation fault controls', () => {
  async function fixture(label = 'A', spaced = false) {
    const control = memory({ retainedToolInvocationFaults: true })
    const journal = control.port
    const entries = []
    for (const id of ['fault-execution-1', 'fault-execution-2']) {
      const calls = ['first', 'second'].map(name => {
        const call = ok(toolReferences.decodeToolCallId(`${label}-${id}-${name}`))
        const parts = {
          tenant: access.tenant,
          call,
          admission: ok(toolReferences.decodeToolOperationId(`${label}-${id}-${name}-admission`)),
        }
        const reference = ok(toolReferences.encodeToolInvocationRef(parts))
        return { parts, reference, raw: spaced ? ` \n${reference} ` : reference }
      })
      const opened = seed(
        control,
        id,
        'input-1',
        calls.map(({ parts, raw }): PendingCall => ({
          action: ok(decodeActionId(parts.call)),
          consumption: consumption(parts.call),
          position: { owner: 'agent', work: id, position: 'T0', purpose: 'action' },
          fixed: evidence('request'),
          kind: 'tool',
          purpose: 'action',
          association: 'associated',
          reference: raw as toolReferences.ToolInvocationRef,
          acceptance: 'accepted',
        })),
      )
      const selectors = []
      for (const [index, { parts, raw }] of calls.entries()) {
        expect(toolReferences.resolveToolInvocationRef(raw, access.tenant)).toEqual({ ok: parts })
        const accepted = {
          ...access,
          execution: opened.execution,
          operation: operation(index === 0 ? 'C' : 'C2'),
          command: { kind: 'interrupt-tool', call: parts.call, reason: evidence('reason') },
        } as const
        ok(await journal.control(accepted))
        selectors.push({
          tenant: access.tenant,
          execution: opened.execution,
          control: accepted.operation,
        })
      }
      ok(
        await journal.control({
          ...access,
          execution: opened.execution,
          operation: operation('suspend'),
          command: { kind: 'suspend', reason: evidence('suspend') },
        }),
      )
      const first = calls[0]
      const selector = selectors[0]
      const second = selectors[1]
      if (first === undefined || selector === undefined || second === undefined)
        throw new Error('fixture requires two calls')
      const recording = {
        ...access,
        execution: opened.execution,
        operation: operation('R'),
        target: selector.control,
        stage: 'producer-confirmed',
        state: 'reached',
        source: evidence('confirmed'),
      } as const
      const receipt = ok(await journal.recordControl(recording))
      entries.push({ opened, selector, second, first, recording, receipt })
    }
    const first = entries[0]
    const second = entries[1]
    if (first === undefined || second === undefined)
      throw new Error('fixture requires two executions')
    return { control, journal, entries, first, second }
  }

  async function observeAll(store: Awaited<ReturnType<typeof fixture>>) {
    const observations = []
    for (const { opened } of store.entries) {
      const events: AgentEvent[] = []
      let after: string | null = null
      for (;;) {
        const page: EventPage = ok(
          await store.journal.output.read({
            ...access,
            execution: opened.execution,
            after,
            limit: 1,
          }),
        )
        if (page.kind !== 'page') throw new Error('fixture must retain all events')
        events.push(...page.events)
        if (page.caughtUp) break
        after = page.next
      }
      const queries = []
      for (const name of [
        `open-${opened.execution}`,
        'C',
        'C2',
        'suspend',
        'R',
        'pending-R',
        'new-R',
      ]) {
        queries.push(
          ok(
            await store.journal.query({
              ...access,
              execution: opened.execution,
              operation: operation(name),
            }),
          ),
        )
      }
      observations.push({ snapshot: view(store.control, opened.execution), events, queries })
    }
    return observations
  }

  it('captures strict opt-in once and rejects disabled input without reading it', () => {
    const late = { retainedToolInvocationFaults: false }
    const disabled = memory(late)
    late.retainedToolInvocationFaults = true
    for (const option of [undefined, false, null, 0, 1, 'true']) {
      const instance: ReturnType<typeof memory> = Reflect.apply(
        createMemoryAgentJournal,
        undefined,
        [{ retainedToolInvocationFaults: option }],
      )
      for (const target of [disabled, instance]) {
        const hostile = {
          get tenant() {
            throw new Error('disabled control read input')
          },
        }
        expect(Reflect.apply(target.setRetainedToolInvocationFault, target, [hostile])).toEqual({
          kind: 'rejected',
          reason: 'disabled',
        })
        expect(Reflect.apply(target.setRetainedToolInvocationFault, target, [null])).toEqual({
          kind: 'rejected',
          reason: 'disabled',
        })
      }
    }
    const options = { retainedToolInvocationFaults: true }
    const enabled = memory(options)
    options.retainedToolInvocationFaults = false
    expect(
      enabled.setRetainedToolInvocationFault({
        tenant: access.tenant,
        execution: execution(),
        control: operation('C'),
        fault: null,
      }),
    ).toEqual({ kind: 'rejected', reason: 'target-unavailable' })
    const assembly = createTestAgentDependencies<string>({
      journal: { retainedToolInvocationFaults: true },
    })
    expect(
      assembly.controls.journal.setRetainedToolInvocationFault({
        tenant: access.tenant,
        execution: execution(),
        control: operation('C'),
        fault: null,
      }),
    ).toEqual({ kind: 'rejected', reason: 'target-unavailable' })
    expect('setRetainedToolInvocationFault' in assembly.controls.journal.port).toBe(false)
  })

  it('rejects invalid shapes before selection without changing storage or its recovery baseline', async () => {
    const store = await fixture()
    const s0 = await observeAll(store)
    const input = { ...store.first.selector, fault: { kind: 'malformed' } } as const
    expect(store.control.setRetainedToolInvocationFault(input)).toEqual({ kind: 'applied' })
    const s1 = await observeAll(store)
    const invalidInputs: readonly unknown[] = [
      null,
      undefined,
      [],
      'input',
      {},
      { ...input, tenant: {} },
      { ...input, tenant: undefined },
      { ...input, execution: '' },
      { ...input, execution: 'has space' },
      { ...input, control: 1 },
      { ...input, control: '' },
      { ...input, extra: true },
      { ...input, [Symbol('extra')]: true },
      { ...input, fault: undefined },
      { ...input, fault: false },
      { ...input, fault: [] },
      { ...input, fault: {} },
      { ...input, fault: { kind: 'other' } },
      { ...input, fault: { kind: 'malformed', reference: store.first.first.reference } },
      {
        ...input,
        get fault() {
          throw new Error('getter must not run')
        },
      },
      {
        ...input,
        fault: {
          get kind() {
            throw new Error('getter must not run')
          },
        },
      },
      {
        ...input,
        execution: execution('missing'),
        fault: { kind: 'other' },
      },
    ]
    for (const invalidInput of invalidInputs) {
      expect(
        Reflect.apply(store.control.setRetainedToolInvocationFault, store.control, [invalidInput]),
      ).toEqual({ kind: 'rejected', reason: 'invalid-input' })
      expect(await observeAll(store)).toEqual(s1)
    }
    expect(store.control.setRetainedToolInvocationFault({ ...input, fault: null })).toEqual({
      kind: 'cleared',
    })
    expect(await observeAll(store)).toEqual(s0)
  })

  it.each(['request', 'fault'] as const)(
    'accepts ordinary and null prototypes but rejects a custom %s prototype with the same data',
    async level => {
      const store = await fixture()
      const s0 = await observeAll(store)
      const input = { ...store.first.selector, fault: { kind: 'malformed' } }
      function withPrototype(prototype: object | null) {
        const request = { ...input, fault: { ...input.fault } }
        Object.setPrototypeOf(level === 'request' ? request : request.fault, prototype)
        return request
      }
      for (const prototype of [Object.prototype, null]) {
        expect(
          Reflect.apply(store.control.setRetainedToolInvocationFault, store.control, [
            withPrototype(prototype),
          ]),
        ).toEqual({ kind: 'applied' })
        const changed = await observeAll(store)
        expect(changed[0]?.snapshot.controls[0]).toMatchObject({
          toolInvocation: 'memory-journal:malformed-retained-tool-invocation',
        })
        expect(store.control.setRetainedToolInvocationFault({ ...input, fault: null })).toEqual({
          kind: 'cleared',
        })
        expect(await observeAll(store)).toEqual(s0)
      }
      expect(
        store.control.setRetainedToolInvocationFault({
          ...store.first.selector,
          fault: { kind: 'malformed' },
        }),
      ).toEqual({ kind: 'applied' })
      const s1 = await observeAll(store)
      expect(
        Reflect.apply(store.control.setRetainedToolInvocationFault, store.control, [
          withPrototype({ custom: true }),
        ]),
      ).toEqual({ kind: 'rejected', reason: 'invalid-input' })
      expect(await observeAll(store)).toEqual(s1)
      expect(store.control.setRetainedToolInvocationFault({ ...input, fault: null })).toEqual({
        kind: 'cleared',
      })
      expect(await observeAll(store)).toEqual(s0)
    },
  )

  it.each(['request', 'fault'] as const)(
    'rejects an equal-key-count %s with a substituted required field',
    async level => {
      const store = await fixture()
      const s0 = await observeAll(store)
      const input = { ...store.first.selector, fault: { kind: 'malformed' } } as const
      expect(store.control.setRetainedToolInvocationFault(input)).toEqual({ kind: 'applied' })
      const s1 = await observeAll(store)
      const substituted =
        level === 'request'
          ? {
              execution: input.execution,
              control: input.control,
              fault: { kind: 'malformed' },
              unrelated: input.tenant,
            }
          : { ...input, fault: { unrelated: 'malformed' } }
      expect(Reflect.ownKeys(substituted)).toHaveLength(Reflect.ownKeys(input).length)
      if (level === 'fault') expect(Reflect.ownKeys(substituted.fault)).toHaveLength(1)
      expect(
        Reflect.apply(store.control.setRetainedToolInvocationFault, store.control, [substituted]),
      ).toEqual({ kind: 'rejected', reason: 'invalid-input' })
      expect(await observeAll(store)).toEqual(s1)
      expect(store.control.setRetainedToolInvocationFault({ ...input, fault: null })).toEqual({
        kind: 'cleared',
      })
      expect(await observeAll(store)).toEqual(s0)
    },
  )

  it('selects the accepted C in exactly one owned execution and hides unavailable targets', async () => {
    const store = await fixture()
    const s0 = await observeAll(store)
    const target = store.second.second
    expect(
      store.control.setRetainedToolInvocationFault({ ...target, fault: { kind: 'malformed' } }),
    ).toEqual({ kind: 'applied' })
    const expected = s0.map(item => ({
      ...item,
      snapshot: {
        ...item.snapshot,
        controls: item.snapshot.controls.map(record =>
          item.snapshot.execution === target.execution && record.operation === target.control
            ? { ...record, toolInvocation: 'memory-journal:malformed-retained-tool-invocation' }
            : record,
        ),
      },
    }))
    expect(await observeAll(store)).toEqual(expected)
    for (const selector of [
      { ...target, execution: execution('missing') },
      { ...target, control: operation('missing') },
      { ...target, control: operation('R') },
      { ...target, tenant: otherTenant.tenant },
      { ...target, tenant: otherTenant.tenant, control: operation('suspend') },
    ]) {
      expect(store.control.setRetainedToolInvocationFault({ ...selector, fault: null })).toEqual({
        kind: 'rejected',
        reason: 'target-unavailable',
      })
      expect(await observeAll(store)).toEqual(expected)
    }
    expect(
      store.control.setRetainedToolInvocationFault({
        ...target,
        control: operation('suspend'),
        fault: null,
      }),
    ).toEqual({ kind: 'rejected', reason: 'not-tool-control' })
    expect(await observeAll(store)).toEqual(expected)
    expect(store.control.setRetainedToolInvocationFault({ ...target, fault: null })).toEqual({
      kind: 'cleared',
    })
    expect(await observeAll(store)).toEqual(s0)
  })

  it('keeps the first exact bytes across repeated faults and clears only the selected field', async () => {
    const store = await fixture('spaced', true)
    const s0 = await observeAll(store)
    const selector = store.first.selector
    for (const fault of [{ kind: 'malformed' }, { kind: 'malformed' }]) {
      expect(
        Reflect.apply(store.control.setRetainedToolInvocationFault, store.control, [
          { ...selector, fault },
        ]),
      ).toEqual({ kind: 'applied' })
    }
    expect(view(store.control, selector.execution).controls[0]?.toolInvocation).toBe(
      'memory-journal:malformed-retained-tool-invocation',
    )
    expect(
      store.control.setRetainedToolInvocationFault({
        ...store.second.selector,
        fault: { kind: 'malformed' },
      }),
    ).toEqual({ kind: 'applied' })
    const otherFault = (await observeAll(store))[1]
    ok(
      await store.journal.recordControl({
        ...store.first.recording,
        operation: operation('other-stage'),
        target: store.first.second.control,
      }),
    )
    const beforeClear = await observeAll(store)
    expect(store.control.setRetainedToolInvocationFault({ ...selector, fault: null })).toEqual({
      kind: 'cleared',
    })
    const expected = beforeClear.map(item => ({
      ...item,
      snapshot: {
        ...item.snapshot,
        controls: item.snapshot.controls.map(record =>
          item.snapshot.execution === selector.execution && record.operation === selector.control
            ? { ...record, toolInvocation: store.first.first.raw }
            : record,
        ),
      },
    }))
    expect(await observeAll(store)).toEqual(expected)
    expect((await observeAll(store))[1]).toEqual(otherFault)
    expect(store.control.setRetainedToolInvocationFault({ ...selector, fault: null })).toEqual({
      kind: 'cleared',
    })
    expect(await observeAll(store)).toEqual(expected)
    expect(s0[0]?.snapshot.controls[0]?.toolInvocation).toBe(store.first.first.raw)
    expect(store.first.first.raw).not.toBe(store.first.first.reference)
  })

  it('keeps baselines separate across instances with identical selector IDs', async () => {
    const a = await fixture('A')
    const b = await fixture('B')
    const a0 = await observeAll(a)
    const b0 = await observeAll(b)
    expect(
      a.control.setRetainedToolInvocationFault({
        ...a.first.selector,
        fault: { kind: 'malformed' },
      }),
    ).toEqual({ kind: 'applied' })
    expect(await observeAll(b)).toEqual(b0)
    expect(
      b.control.setRetainedToolInvocationFault({
        ...b.first.selector,
        fault: { kind: 'malformed' },
      }),
    ).toEqual({ kind: 'applied' })
    expect(a.control.setRetainedToolInvocationFault({ ...a.first.selector, fault: null })).toEqual({
      kind: 'cleared',
    })
    expect(await observeAll(a)).toEqual(a0)
    expect(b.control.setRetainedToolInvocationFault({ ...b.first.selector, fault: null })).toEqual({
      kind: 'cleared',
    })
    expect(await observeAll(b)).toEqual(b0)
  })

  it('preserves queued failures and pending original input through fault and clear', async () => {
    const store = await fixture()
    const { control, journal, first } = store
    const selector = first.selector
    const { inputWatermark } = view(control, selector.execution)
    control.failNext('recordControl', { kind: 'unavailable' })
    control.failNextRead('inputs')
    expect(
      control.setRetainedToolInvocationFault({ ...selector, fault: { kind: 'malformed' } }),
    ).toEqual({ kind: 'applied' })
    expect(control.setRetainedToolInvocationFault({ ...selector, fault: null })).toEqual({
      kind: 'cleared',
    })
    expect(
      failure(
        await journal.inputs({
          ...access,
          execution: selector.execution,
          watermark: inputWatermark,
        }),
      ),
    ).toMatchObject({ kind: 'unavailable' })
    expect(
      failure(await journal.recordControl({ ...first.recording, operation: operation('new-R') })),
    ).toMatchObject({ kind: 'unavailable' })
    expect(ok(await journal.query({ ...first.recording, operation: operation('new-R') }))).toEqual({
      kind: 'unknown',
    })
    const reference = ok(
      toolReferences.encodeToolOperationRef({
        ...first.first.parts,
        operation: ok(toolReferences.decodeToolOperationId('stop')),
      }),
    )
    const pending = {
      ...first.recording,
      operation: operation('pending-R'),
      toolOperation: reference,
    }
    control.failNext('recordControl', { kind: 'commit-unknown', outcome: 'pending' })
    expect(failure(await journal.recordControl(pending))).toEqual({
      kind: 'commit-unknown',
      operation: pending.operation,
    })
    const held = await observeAll(store)
    expect(
      control.setRetainedToolInvocationFault({ ...selector, fault: { kind: 'malformed' } }),
    ).toEqual({ kind: 'applied' })
    pending.toolOperation = ok(
      toolReferences.encodeToolOperationRef({
        ...first.first.parts,
        operation: ok(toolReferences.decodeToolOperationId('replacement')),
      }),
    )
    expect(control.setRetainedToolInvocationFault({ ...selector, fault: null })).toEqual({
      kind: 'cleared',
    })
    expect(await observeAll(store)).toEqual(held)
    expect(control.settle(selector.execution, pending.operation, 'applied')).toBe(true)
    const receipt = ok(await journal.recordControl({ ...pending, toolOperation: reference }))
    expect(ok(await journal.query(pending))).toEqual({ kind: 'committed', receipt })
    expect(view(control, selector.execution).controls[0]?.toolOperation).toBe(reference)
    expect(failure(await journal.recordControl(pending))).toEqual({
      kind: 'conflict',
      operation: pending.operation,
    })
    expect(control.settle(selector.execution, pending.operation, 'applied')).toBe(false)
  })
})

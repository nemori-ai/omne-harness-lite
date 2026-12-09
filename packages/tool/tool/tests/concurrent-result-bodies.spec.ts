import { afterEach, expect, it } from 'vitest'
import type { ToolLedgerStore } from '@omne-harness/tool'
import { admitCall, auditQueues, startHarness } from './start-values.ts'
import {
  available,
  callId,
  configuration,
  evidence,
  functionDefinition,
  ok,
  operationId,
  principalA,
  tenantA,
  testSettlementPorts,
  text,
} from './runtime-values.ts'

afterEach(auditQueues)

const L = 8192
const limits = { concurrency: 2, scopeBudget: null, foregroundMs: null, backgroundAfterMs: null }

it('keeps the result body of each call its own when one call finishes while the body of another is still open', async () => {
  const ports = testSettlementPorts()
  let finishing = false
  let firstCommits = 0
  let release = () => {}
  const held = new Promise<void>(resolve => {
    release = resolve
  })
  let reached = () => {}
  const sealing = new Promise<void>(resolve => {
    reached = resolve
  })
  const harness = startHarness({
    offloading: { ...configuration().offloading, maxInlineUtf8Bytes: L },
    environmentsPort: base => ({ ...base, adoption: ports.releaseInspection.adoption }),
    store: (memory): ToolLedgerStore => ({
      durability: 'none',
      scanPending: input => memory.scanPending(input),
      usage: query => memory.usage(query),
      readRecord: memory.readRecord,
      due: memory.due,
      definition: memory.definition,
      read: domain => memory.read(domain),
      // The second commit of the first call while it finishes is the one that seals its body.
      commit: async input => {
        const sealsFirst =
          finishing &&
          input.domain.kind === 'call' &&
          input.domain.call === callId('first') &&
          ++firstCommits === 2
        if (sealsFirst) {
          reached()
          await held
        }
        return memory.commit(input)
      },
    }),
  })
  const availability = available(functionDefinition({ backgroundAllowed: false }))
  const bodies = { first: 'a'.repeat(3 * L), second: 'b'.repeat(5 * L) }
  const finish = async (name: keyof typeof bodies) => {
    await admitCall(harness, name, { availability, command: null, limits })
    await harness.drive(name)
    const access = { principal: principalA, tenant: tenantA, call: callId(name) }
    const recovery = ok(await harness.commands.loadRecovery(access))
    const { start } = recovery
    if (start === null) throw new Error(`${name} did not start`)
    return () =>
      harness.ledger.finalPlanner.planFinal({
        ...access,
        start,
        source: evidence(`final-source-${name}`),
        operation: operationId(`final-${name}`),
        final: {
          kind: 'final',
          result: {
            content: [text('answer', bodies[name])],
            data: { kind: 'none' },
            original: { kind: 'none' },
            attachments: [],
          },
          terminal: { kind: 'completed' },
          effect: { kind: 'occurred', evidence: evidence(`effect-${name}`) },
        },
      })
  }
  const [first, second] = [await finish('first'), await finish('second')]
  finishing = true
  const firstPlanned = first()
  await sealing
  const secondPlanned = await second()
  release()
  const planned = [await firstPlanned, secondPlanned]
  expect(planned.map(answer => ('ok' in answer ? 'ok' : answer.failure))).toEqual(['ok', 'ok'])
  const sizes = planned.map(answer => {
    const original = ok(answer).result.original
    return original.kind === 'offloaded' ? Number(original.source.bytes) : null
  })
  expect(sizes).toEqual([3 * L, 5 * L])
})

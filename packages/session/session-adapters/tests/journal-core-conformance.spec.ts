import { describe, it } from 'vitest'
import { foldLoopRecord, type LoopRecordEntry } from '@omne-harness/agent-contract'
import {
  agentJournalCoreConformance,
  type AgentJournalCoreFixture,
  type AgentJournalCoreJournal,
  type AgentJournalCoreOpened,
} from '@omne-harness/agent-contract/testing'
import { memoryOtherAccess, operationId } from '@omne-harness/session-contract/testing'
import { scene, ok, operation, evidence, instance } from './fixtures/common-journal.ts'
import { accept, handed } from './fixtures/progression.ts'
import { toolCall } from './fixtures/tool-call.ts'

const fixture: AgentJournalCoreFixture<string> = { open: name => openScene(name) }

async function openScene(name: string): Promise<AgentJournalCoreOpened<string>> {
  const s = await scene(`core-${name}`)
  ok(await handed(s))
  const at = { ...s.access, execution: s.execution }
  const handedOver = new Set<string>()
  const journal: AgentJournalCoreJournal<string> = {
    ...s.view.journal,
    ...s.view.loopJournal,
    async submit(input) {
      const answered = await s.view.journal.submit(input)
      if (
        'ok' in answered &&
        input.lineage.kind === 'new-input' &&
        !handedOver.has(input.value.id)
      ) {
        handedOver.add(input.value.id)
        ok(await handed(s, { id: input.value.id, receipt: answered.ok.evidence }))
      }
      return answered
    },
  }
  return {
    journal,
    access: s.access,
    otherAccess: memoryOtherAccess('intruder', `core-${name}`),
    execution: s.execution,
    receipt: s.opened.receipt,
    authority: s.opened.authority,
    acceptInput: label => accept(s, `input-${label}`),
    // A tool call issued with its effect: its placeholder result goes to custody.
    produceResult: async label => {
      const tool = toolCall(s.access.tenant, label)
      const record = ok(await s.view.loopJournal.loadLoop(at))
      const authority = record.executionAttachment
      if (authority === null) throw new Error('an active attachment is expected')
      const call = ok(foldLoopRecord(record.entries)).calls.length + 1
      const target = { kind: 'tool' as const, tool: 'tool', action: tool.pending.action }
      const point = { call, point: 'before_action', action: null } as const
      const issued: LoopRecordEntry[] = [
        { kind: 'asked', call, target, request: null },
        { kind: 'agent-pass', ...point, chain: [] },
        { kind: 'agent-passed', ...point, outcome: 'go', effect: null },
        { kind: 'issued', call, target },
      ]
      ok(
        await s.view.loopJournal.appendLoop({
          ...at,
          operation: operation(`issue-${label}`),
          authority,
          expected: record.revision,
          append: issued,
          events: [],
          effects: [{ action: tool.pending.action, pending: tool.pending, authority }],
          caller: { kind: 'none' },
        }),
      )
      return {
        result: tool.placeholder,
        consumption: tool.pending.consumption,
        transfer: {
          kind: 'custody',
          result: tool.placeholder,
          consumption: tool.pending.consumption,
          retained: evidence(`custody-${label}`),
        },
      }
    },
    faultNext: (method, outcome) =>
      s.view.controls.failNext(method, { kind: 'commit-unknown', outcome }),
    takeover: async label => {
      const before = ok(await s.backend.transactions.readWork(s.access))
      if (before.run.kind !== 'active') throw new Error('active Run expected')
      const claimed = ok(
        await s.backend.transactions.commit({
          access: s.access,
          command: {
            kind: 'claim',
            input: {
              tenant: s.access.tenant,
              session: s.access.session,
              operation: operationId(`claim-${label}`),
              run: before.run.run,
              instance: { owner: 'agent', id: label },
              continuity: evidence(`continuity-${label}`),
              expected: before.run.revision,
            },
          },
          guards: [],
        }),
      )
      return ok(
        await s.view.journal.attach({
          ...at,
          operation: operation(`attach-${label}`),
          instance: instance(label),
          grant: claimed.receipt.source,
          recovery: evidence(`recovery-${label}`),
          takeover: evidence(`takeover-${label}`),
        }),
      ).authority
    },
  }
}

describe('the session-log Journal passes the core conformance suite on loop executions', () => {
  for (const entry of agentJournalCoreConformance(fixture)) {
    it(entry.name, async () => {
      await entry.run()
    })
  }
})

import { describe, it } from 'vitest'
import type { AgentEvent, EventPage } from '@omne-harness/agent-contract'
import {
  agentJournalEntriesConformance,
  type AgentJournalEntriesFixture,
} from '@omne-harness/agent-contract/testing'
import { createMemoryAgentJournal } from '@omne-harness/agent/testing'
import {
  acceptedInput,
  access,
  entriesOf,
  evidence,
  instance,
  ok,
  operation,
  otherTenant,
  seedInput,
} from './journal-support.ts'

function fixture() {
  const memory = createMemoryAgentJournal<string>({ coordination: 'standalone' })
  const journal = memory.port
  const received = memory.provider.received
  if (received === null) throw new Error('joint provider required')
  const entriesFixture: AgentJournalEntriesFixture<string> = {
    access,
    otherAccess: otherTenant,
    entries: memory.provider.entries,
    async open(who, execution) {
      return memory.seed(
        seedInput({
          ...who,
          execution,
          operation: operation(`open-${execution}`),
          instance: instance(),
          grant: null,
          initial: [acceptedInput('initial')],
        }),
      ).authority
    },
    async supersede(who, execution) {
      return ok(
        await journal.attach({
          ...who,
          execution,
          operation: operation(`attach-${execution}`),
          instance: instance('replacement'),
          grant: null,
          takeover: evidence('takeover'),
          recovery: evidence('recovery'),
        }),
      ).authority
    },
    async end(who, execution) {
      if (memory.end(execution, { kind: 'complete' }, who.tenant) === undefined)
        throw new Error('expected an execution that has not ended')
    },
    async detach(who, execution) {
      const authority = memory.view(execution, who.tenant)?.executionAttachment
      if (!authority) throw new Error('expected attachment')
      ok(
        await journal.detach({
          ...who,
          execution,
          operation: operation(`detach-${execution}`),
          authority,
          reason: evidence('detach'),
        }),
      )
    },
    async failNextRecord(_who, _execution, fault) {
      memory.failNext('record', fault)
    },
    async read(who, execution) {
      return memory.view(execution, who.tenant) === undefined
        ? undefined
        : entriesOf(memory.provider.entries, { ...who, execution })
    },
    async events(who, execution) {
      const events: AgentEvent[] = []
      let after: string | null = null
      for (;;) {
        const page: EventPage = ok(
          await journal.output.read({ ...who, execution, after, limit: 100 }),
        )
        if (page.kind !== 'page') throw new Error('expected a page')
        events.push(...page.events)
        if (page.caughtUp) return events
        after = page.next
      }
    },
  }
  const joint = {
    ...memory.receiving,
    ...memory.provider,
    received,
    async inspect(who: typeof access, execution: Parameters<typeof memory.receiving.inspect>[1]) {
      const stats = await memory.receiving.inspect(who, execution)
      return { ...stats, revision: stats.revision - 1 }
    },
  }
  return { entriesFixture, joint }
}

describe('one memory Journal received provider', () => {
  const { entriesFixture, joint } = fixture()
  for (const scenario of agentJournalEntriesConformance(entriesFixture, {
    received: 'required',
    joint,
  })) {
    if ('uncovered' in scenario) it.skip(`${scenario.name} (${scenario.uncovered})`, scenario.run)
    else it(scenario.name, scenario.run)
  }
})

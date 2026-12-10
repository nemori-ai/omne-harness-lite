// The four host rows take evidence only the entry holds: what this process may prove about work it does not run.
import type { ContactEvidence } from '../contact-evidence.ts'
import { enabledExtensionsOf } from '../rows/agent-host/enabled-extensions.ts'
import { createAgentHostRow } from '../rows/agent-host/index.ts'
import { createModelHostRow } from '../rows/model-host/index.ts'
import { createModelRecordsRow } from '../rows/model-records/index.ts'
import { createToolRecordsRow } from '../rows/tool-runtime/index.ts'
import { releaseLoopCallSources } from './named-calls.ts'
import { systemExtensionsOf } from '../rows/system-extensions/index.ts'

export function entryHostRows(evidence: ContactEvidence): Readonly<Record<string, unknown>> {
  return Object.freeze({
    agentHostRow: createAgentHostRow({
      ...releaseLoopCallSources,
      enabledExtensionsOf,
      systemExtensionsOf,
      lostContact: (instance, about) => evidence.agent(instance, about),
    }),
    modelHostRow: createModelHostRow({ lostContact: call => evidence.call(call) }),
    modelRecordsRow: createModelRecordsRow({ adopt: target => evidence.call(target.call) }),
    toolRecordsRow: createToolRecordsRow({ lostContact: instance => evidence.tool(instance) }),
  })
}

// Replaces the unbound instances that come with the release table; an instance a caller bound stays.
export function withEntryRows(
  given: Readonly<Record<string, unknown>>,
  defaults: Readonly<Record<string, unknown>>,
  rows: Readonly<Record<string, unknown>>,
): Readonly<Record<string, unknown>> {
  const bound = Object.entries(rows).filter(
    ([name]) => given[name] === undefined || given[name] === defaults[name],
  )
  return Object.freeze({ ...given, ...Object.fromEntries(bound) })
}

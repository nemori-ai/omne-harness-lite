// The four host rows take evidence only the entry holds: which process holds the state root.
import { enabledExtensionsOf } from '../rows/agent-host/enabled-extensions.ts'
import { createAgentHostRow } from '../rows/agent-host/index.ts'
import { createModelHostRow } from '../rows/model-host/index.ts'
import { createModelRecordsRow } from '../rows/model-records/index.ts'
import { createToolRecordsRow } from '../rows/tool-runtime/index.ts'
import { releaseToolRequestsOf } from './tool-requests.ts'
import { lostContactBy, type StateLock } from '../state-lock.ts'
import { systemExtensionsOf } from '../rows/system-extensions/index.ts'

export function entryHostRows(
  lock: () => StateLock | undefined,
): Readonly<Record<string, unknown>> {
  return Object.freeze({
    agentHostRow: createAgentHostRow({
      toolRequestsOf: releaseToolRequestsOf,
      enabledExtensionsOf,
      systemExtensionsOf,
      lostContact: lostContactBy(lock, 'instance'),
    }),
    modelHostRow: createModelHostRow({ lostContact: lostContactBy(lock, 'call') }),
    modelRecordsRow: createModelRecordsRow({
      adopt: target => lostContactBy(lock, 'call')(target.call),
    }),
    toolRecordsRow: createToolRecordsRow({ lostContact: lostContactBy(lock, 'instance') }),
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

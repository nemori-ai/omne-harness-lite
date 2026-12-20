import type { ContactEvidence } from '../contact-evidence.ts'

export const HOST_ROW_NAMES = [
  'agentHostRow',
  'modelHostRow',
  'modelRecordsRow',
  'toolRecordsRow',
] as const

export async function loadEntryHostRows(
  evidence: ContactEvidence,
  names: ReadonlySet<string> = new Set(HOST_ROW_NAMES),
): Promise<Readonly<Record<string, unknown>>> {
  const entries = new Map<string, unknown>()
  await Promise.all([
    names.has('agentHostRow')
      ? Promise.all([
          import('../rows/agent-host/index.ts'),
          import('../rows/agent-host/enabled-extensions.ts'),
          import('../rows/system-extensions/index.ts'),
          import('./named-calls.ts'),
        ]).then(
          ([
            { createAgentHostRow },
            { enabledExtensionsOf },
            { systemExtensionsOf },
            { releaseLoopCallSources },
          ]) => {
            entries.set(
              'agentHostRow',
              createAgentHostRow({
                ...releaseLoopCallSources,
                enabledExtensionsOf,
                systemExtensionsOf,
                lostContact: (instance, about) => evidence.agent(instance, about),
              }),
            )
          },
        )
      : Promise.resolve(),
    names.has('modelHostRow')
      ? import('../rows/model-host/index.ts').then(({ createModelHostRow }) => {
          entries.set(
            'modelHostRow',
            createModelHostRow({ lostContact: call => evidence.call(call) }),
          )
        })
      : Promise.resolve(),
    names.has('modelRecordsRow')
      ? import('../rows/model-records/index.ts').then(({ createModelRecordsRow }) => {
          entries.set(
            'modelRecordsRow',
            createModelRecordsRow({ adopt: target => evidence.call(target.call) }),
          )
        })
      : Promise.resolve(),
    names.has('toolRecordsRow')
      ? import('../rows/tool-runtime/index.ts').then(({ createToolRecordsRow }) => {
          entries.set(
            'toolRecordsRow',
            createToolRecordsRow({ lostContact: instance => evidence.tool(instance) }),
          )
        })
      : Promise.resolve(),
  ])
  const ordered: Record<string, unknown> = {}
  for (const name of HOST_ROW_NAMES) {
    if (entries.has(name)) ordered[name] = entries.get(name)
  }
  return Object.freeze(ordered)
}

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

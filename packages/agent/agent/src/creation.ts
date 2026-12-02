import type { ContentBlock } from '@omne-harness/content-block'
import type { Failure } from '@omne-harness/agent-contract'
import { judgeOptions } from './configuration.ts'
import type { AgentConfiguration, AgentDependencies, AgentRuntimeOptions } from './construction.ts'

const REQUIRED = [
  'journal',
  'access',
  'models',
  'adoptions',
  'conditions',
  'requests',
  'selection',
  'handoff',
  'clock',
] as const satisfies readonly (keyof AgentDependencies<unknown, ContentBlock>)[]

/** What a creation checks of the dependencies: the required ones and the registration handle. */
type Checked<P, B extends ContentBlock> = Pick<
  AgentDependencies<P, B>,
  (typeof REQUIRED)[number] | 'registration'
>

function isPresent(value: unknown): boolean {
  return (typeof value === 'object' || typeof value === 'function') && value !== null
}

function foreignRegistration<P, B extends ContentBlock>(
  dependencies: Checked<P, B>,
  options: AgentRuntimeOptions,
): Failure | undefined {
  const { registration } = dependencies
  if (!isPresent(registration) || registration?.instance === options.binding.instance)
    return undefined
  return { kind: 'denied', action: 'createAgentRuntime' }
}

function absentDependency<P, B extends ContentBlock>(
  dependencies: Checked<P, B>,
): Failure | undefined {
  const absent = REQUIRED.find(name => !isPresent(dependencies[name]))
  if (absent === undefined) return undefined
  return {
    kind: 'unavailable',
    owner: '@omne-harness/agent',
    diagnostic: `required dependency ${absent} is absent`,
  }
}

function undeclaredCapability<P, B extends ContentBlock>(
  dependencies: Checked<P, B>,
  configuration: AgentConfiguration,
): Failure | undefined {
  const { coordination, participants } = dependencies.journal.capabilities
  if (coordination !== configuration.coordination) return { kind: 'unsupported' }
  return configuration.jointCommits.every(kind => participants.has(kind))
    ? undefined
    : { kind: 'unsupported' }
}

/** What creating a runtime refuses, in the order Agent SPEC 158 gives. */
export function creationRefusal<P, B extends ContentBlock>(
  dependencies: Checked<P, B>,
  options: AgentRuntimeOptions,
): Failure | undefined {
  return (
    judgeOptions(options) ??
    foreignRegistration(dependencies, options) ??
    absentDependency(dependencies) ??
    undeclaredCapability(dependencies, options.configuration)
  )
}

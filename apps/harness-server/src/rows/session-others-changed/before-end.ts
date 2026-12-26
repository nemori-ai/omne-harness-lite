import { createHash } from 'node:crypto'
import type {
  EnabledExtension,
  ExtensionInvocationResult,
  ExtensionPosition,
} from '@omne-harness/agent-contract'
import type { SystemExtensionProvider } from '../system-extensions/index.ts'
import type { SessionOthersChanged } from './service.ts'

const OWNER = 'session-others-changed'
const OBSERVED: ExtensionInvocationResult = { kind: 'output', value: { kind: 'observed' } }
const VETO: ExtensionInvocationResult = {
  kind: 'output',
  value: {
    kind: 'veto',
    reason: 'others changed files of this session, which it is told of first',
  },
}

function member(name: string): EnabledExtension<ExtensionPosition> {
  const digest = createHash('sha256').update(`${OWNER}:${name}/1`).digest('hex')
  return Object.freeze({
    declaration: Object.freeze({
      name,
      position: 'before_terminal',
      power: 'veto',
      implementation: Object.freeze({ kind: 'builtin', builtinName: name }),
      onError: 'ignore',
      unavailability: 'skip',
    }),
    implementation: Object.freeze({ owner: OWNER, name, revision: '1', digest }),
  })
}

/** Asked twice, by the order the release declares: before the work of the round is landed and judged, which may take minutes, and once that is done. */
export const BEFORE_END = ['others-changed-first', 'others-changed-last'] as const

/** A round that failed or was stopped takes no other step: what was changed goes with the next one. */
const isComplete = (subject: object): boolean => {
  const { proposed } = subject as Readonly<{ proposed?: Readonly<{ kind?: unknown }> }>
  return proposed?.kind === 'complete'
}

/** What was changed is told before the round ends: the input it became makes the round take one more step. */
export const beforeEnd = (
  name: (typeof BEFORE_END)[number],
  bringIn: () => SessionOthersChanged['bringIn'] | undefined,
): SystemExtensionProvider => ({
  name,
  members: [member(name.replaceAll('-', '_'))],
  async invoke({ principal, tenant }, _member, { subject }, signal) {
    if (!isComplete(subject)) return OBSERVED
    const answer = await bringIn()?.({ principal, tenant, signal, before: 'end' })
    return answer === 'told' ? VETO : OBSERVED
  },
})

import { createHash } from 'node:crypto'
import { judgeBlockIdentity } from '@omne-harness/content-block'
import type {
  ActionId,
  ActionToolCall,
  AdmissionDecision,
  Failure,
  LoopDenial,
  LoopNested,
  NestedActionTarget,
} from '@omne-harness/agent-contract'
import type { Outcome } from '@omne-harness/operation-result'
import type { ToolDefinition } from '@omne-harness/tool-contract'
import { canonical } from '../canonical.ts'
import type { ToolCallDescription } from '../construction.ts'
import type { PassEffect } from '../extension-chain.ts'
import { json } from '../receiving-values.ts'
import { sourceHalt, undecided, type AdmissionAsk, type Decided } from './admission-steps.ts'
import { rewrittenArguments, vetoReason } from './passes.ts'

export const REWRITTEN = 'an extension rewrote an action the program fixed'

type Answerable = Exclude<AdmissionDecision, { kind: 'need-decision' }>

/** Where one judgment stands; `own` is what only the judge that asked can go on with. */
export type NestedJudgment<S> =
  | Readonly<{ kind: 'refused'; by: string; reason: string; category: LoopDenial }>
  | Readonly<{ kind: 'decided'; decision: Decided }>
  | Readonly<{ kind: 'later'; diagnostic: string }>
  | Readonly<{ kind: 'own'; step: S }>

export type NestedSubject = Readonly<{
  action: ActionId
  original: ActionToolCall
  effectiveArguments: string
  definition: ToolDefinition
  batch: readonly ActionId[]
}>

type Asked = Pick<NestedSubject, 'action' | 'original' | 'effectiveArguments'>

export type NestedJudge<S> = Readonly<{
  describe: ((asked: Asked) => Promise<Outcome<ToolCallDescription, Failure>>) | undefined
  undescribed(failure: Failure, waits: boolean): Promise<NestedJudgment<S>>
  before(subject: NestedSubject): Promise<Readonly<{ effect: PassEffect }> | NestedJudgment<S>>
  admit(ask: AdmissionAsk): Promise<Readonly<{ decision: Answerable }> | NestedJudgment<S>>
}>

const refused = (
  by: string,
  reason: string,
  category: LoopDenial = 'rule',
): NestedJudgment<never> => ({ kind: 'refused', by, reason, category })

async function namedTool<S>(
  judge: NestedJudge<S>,
  action: ActionId,
  target: NestedActionTarget,
): Promise<Omit<NestedSubject, 'action' | 'batch'> | NestedJudgment<S>> {
  const original = originalOf(action, target)
  if (original === null) return refused('admission', 'the arguments are not JSON')
  if (judge.describe === undefined) return refused('admission', 'no tool request source')
  const effectiveArguments = target.arguments
  const described = await judge.describe({ action, original, effectiveArguments })
  if ('failure' in described) {
    const halt = sourceHalt(described.failure)
    return halt?.kind === 'undecidable'
      ? refused('tool-requests', halt.reason)
      : judge.undescribed(described.failure, halt !== null)
  }
  if (described.ok.kind === 'answered') return refused('tool-requests', described.ok.text)
  const { definition } = described.ok
  if (canonical(definition.adoption) !== canonical(target.definition))
    return refused('tool-requests', 'the tool is not the one named')
  return { original, effectiveArguments, definition }
}

function changedByChain(effect: PassEffect, effectiveArguments: string) {
  if (effect.route === 'vetoed') return refused('extension', vetoReason(effect), 'extension')
  const rewritten = rewrittenArguments(effect)
  return rewritten !== null && rewritten !== effectiveArguments
    ? refused('extension', REWRITTEN, 'extension')
    : null
}

function settled(decision: Answerable): NestedJudgment<never> {
  switch (decision.kind) {
    case 'unavailable':
      return { kind: 'later', diagnostic: decision.diagnostic }
    case 'undecidable':
      return refused('admission', decision.diagnostic, undecided(decision))
    case 'deny':
    case 'allow':
      return { kind: 'decided', decision }
  }
}

export async function judgeNested<S>(
  judge: NestedJudge<S>,
  action: ActionId,
  target: NestedActionTarget,
  batch: readonly ActionId[],
): Promise<NestedJudgment<S>> {
  const named = await namedTool(judge, action, target)
  if ('kind' in named) return named
  const before = await judge.before({ action, ...named, batch })
  if ('kind' in before) return before
  const changed = changedByChain(before.effect, named.effectiveArguments)
  if (changed !== null) return changed
  const { original, effectiveArguments } = named
  const { definition } = target
  const admitted = await judge.admit({ action, original, effectiveArguments, definition })
  return 'kind' in admitted ? admitted : settled(admitted.decision)
}

export function originalOf(
  id: LoopNested['action'],
  target: NestedActionTarget,
): ActionToolCall | null {
  let value: unknown
  try {
    value = JSON.parse(target.arguments) as unknown
  } catch {
    return null
  }
  const digest = createHash('sha256').update(id).digest('hex').slice(0, 32)
  const identity = judgeBlockIdentity({
    id: `blk_nested_${digest}`,
    visibility: { toHuman: true, toModel: false },
  })
  if ('rejected' in identity) return null
  return {
    ...identity.ok,
    kind: 'tool_call',
    callId: id,
    name: target.name,
    arguments: json(value),
  }
}

import type {
  AssembledModelInput,
  LlmModelRequest,
  ModelInputMeter,
  ModelPreparationLease,
  ModelProfile,
  RequestBudget,
} from '@omne-harness/model-contract'
import { decoded } from './local-host.ts'

export function assembledOf(request: LlmModelRequest): AssembledModelInput {
  return {
    followUp: 'expected',
    change: 'none',
    continues: null,
    system: request.system,
    messages: request.messages,
    tools: request.tools,
    toolChoice: request.toolChoice,
    parameters: request.parameters,
    representation: request.representation,
    source: request.source,
  }
}

export async function measureOn(
  lease: ModelPreparationLease,
  profile: ModelProfile<'llm'>,
  request: LlmModelRequest,
): ReturnType<ModelInputMeter['measure']> {
  const [binding] = lease.bindings
  const assembled = assembledOf(request)
  const planned = decoded(binding.rules.plan({ profile, supplier: binding.supplier, assembled }))
  return await binding.meter.measure({
    profile: profile.adoption,
    supplier: profile.definition.suppliers[0],
    context: profile.definition.context,
    limits: profile.definition.limits,
    assembled,
    parameters: planned.parameters,
    representation: planned.representation,
  })
}

export function inputEstimate(budget: RequestBudget) {
  const check = budget.checks.find(item => item.metric === 'input-tokens')
  if (check?.measurement.kind !== 'estimate') throw new Error('no estimated input check')
  return check.measurement
}

export function known(account: { usage: readonly unknown[] } | null, name: string): bigint {
  const item = account?.usage.find(entry => Reflect.get(Object(entry), 'name') === name)
  const lexeme: unknown = Reflect.get(Object(item), 'lexeme')
  if (Reflect.get(Object(item), 'state') !== 'known' || typeof lexeme !== 'string')
    throw new Error(`usage ${name} is not known`)
  return BigInt(lexeme)
}

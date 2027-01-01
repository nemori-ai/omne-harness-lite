import { noSandbox } from '../../support/tool-places.ts'
import {
  decisionEvidence,
  type ActionReviewer,
  type AdmissionCheck,
} from '@omne-harness/authorization'
import { systemTime } from '@omne-harness/time-source'
import { writeJsonText } from '@omne-harness/json-text'
import {
  createToolActionResolution,
  createToolCallLabeling,
} from '../../../src/entry/tool-action-resolution.ts'
import { createActionAdmission } from '../../../src/rows/authorization/action-admission.ts'
import { reviewedBy } from '../../../src/rows/authorization/reviewing.ts'
import {
  type ToolPermissionAction,
  type ToolPermissionCheck,
  type ToolPermissionDecision,
} from '../../../src/rows/authorization/current-tool-permission.ts'
import type { SessionDenials } from '../../../src/rows/authorization/session-denials.ts'
import type { TenantPicks } from '../../../src/rows/authorization/tenant-picks.ts'
import type { ToolReleaseDetails } from '@omne-harness/tool-contract'
import { forwardWorld } from '../../entry/tool-forward-support.ts'
import { VERDICT_RELEASE } from '../../support/permission-release.ts'

export const evidence = decisionEvidence('admission-asking-test', '1', {})
export const gate = {
  capabilityId: 'tool.ToyEcho',
  enforcementKey: 'tool.invoke',
  basis: 'verdict-7',
}
export const rules = (...tools: string[]) => ({
  revision: 'r1',
  rules: tools.map(tool => ({ id: tool.toLowerCase(), effect: 'allow', tool })),
})
export const card = { owner: 'cards', record: 'card-1', revision: '1', digest: 'c' }
export const said = { owner: 'cards', record: 'answer-1', revision: '1', digest: 'a' }
export const valueOf = (asked: typeof gate) => ({
  kind: 'object',
  entries: Object.entries(asked).map(([key, value]) => ({ key, value: { kind: 'string', value } })),
})
/** An answer hands back what its card holds of the gate. */
export const chose = (option: string) => ({
  card,
  answer: { kind: 'chosen', option, value: valueOf(gate), evidence: said },
})

export type Setup = Readonly<{
  target?: ToolReleaseDetails<unknown>['target']
  rules?: unknown
  decide?: (
    action: ToolPermissionAction,
  ) => ToolPermissionDecision | Promise<ToolPermissionDecision> | undefined
  picks?: TenantPicks | null
  denials?: SessionDenials | null
  writer?: true
  details?: Pick<ToolReleaseDetails<unknown>, 'describe'>
  express?: (input: unknown) => Promise<'written'>
  resolved?: (input: unknown) => void
  ungated?: true
  targeted?: true
  warn?: (line: string) => void
  review?: ActionReviewer['review'] | null
}>

export async function world(setup: Setup = {}) {
  const forward = await forwardWorld()
  const judged: ToolPermissionAction[] = []
  const identities: unknown[] = []
  const previews: unknown[] = []
  const allowing = {
    check: async (input: unknown) => {
      identities.push(input)
      return { kind: 'allowed', evidence }
    },
  } as unknown as AdmissionCheck
  const check: ToolPermissionCheck = {
    check: async input => {
      judged.push(input)
      return (
        (await setup.decide?.(input)) ??
        (input.definition.name === 'ToyEcho'
          ? { kind: 'ask', evidence, gate }
          : { kind: 'allow', evidence, release: VERDICT_RELEASE })
      )
    },
  }
  const picks: TenantPicks = setup.picks ?? {
    writable: async asked => {
      previews.push(asked)
      return { allow: true, deny: false }
    },
    deniesTarget: async () => false,
    write: async () => 'written',
  }
  const denials: SessionDenials = setup.denials ?? {
    writable: () => true,
    deny: async () => 'written',
  }
  const forwarding = {
    places: noSandbox,
    release: () => forward.release,
    catalog: () => forward.catalog,
    view: () => forward.view,
  }
  const resolution = createToolActionResolution(forwarding)
  const details: ToolReleaseDetails<unknown> | undefined =
    setup.details === undefined && setup.target === undefined
      ? undefined
      : {
          describe: setup.details?.describe ?? (async () => ({ kind: 'none' })),
          target: setup.target ?? (async () => ({ kind: 'none' })),
        }
  const labeling = createToolCallLabeling({
    ...forwarding,
    ...(details === undefined ? {} : { details: () => details }),
  })
  const admission = createActionAdmission({
    ...(setup.warn === undefined ? {} : { warn: setup.warn }),
    actionRules: setup.rules ?? rules('Tools', 'ToyEcho'),
    readAdmission: () => allowing,
    readPermission: () => check,
    readResolution: () => ({
      resolve: async input => {
        setup.resolved?.(input)
        const answer = await resolution.resolve(input)
        if (!('ok' in answer) || answer.ok.kind !== 'own') return answer
        if (setup.ungated) return { ok: { ...answer.ok, gate: { kind: 'ungated' } } }
        const { gate } = answer.ok
        return setup.targeted && gate.kind !== 'ungated'
          ? { ok: { ...answer.ok, gate: { ...gate, gate: { ...gate.gate, targeted: true } } } }
          : answer
      },
    }),
    readLabeling: () => labeling,
    readTargets: () => labeling,
    ...(setup.review === undefined
      ? {}
      : {
          readReviewing: () => ({
            reviewed: input => labeling.reviewed(input),
            ask: subject =>
              reviewedBy(setup.review ? { review: setup.review } : null, subject, systemTime()),
          }),
        }),
    ...(setup.picks === null ? {} : { readPicks: () => picks }),
    ...(setup.denials === null ? {} : { readDenials: () => denials }),
    ...(setup.writer
      ? {
          readAuthorizations: () => ({
            express: setup.express ?? (async () => 'written' as const),
          }),
        }
      : {}),
  })
  const adoption = (name: 'Tools' | 'ToyEcho' | 'Web') => {
    const availability = forward.request(name).availability
    if (availability.kind !== 'available') throw new Error(`${name} unavailable`)
    return availability.definition.adoption
  }
  const admit = async (
    name: 'Tools' | 'ToyEcho' | 'Web',
    args: string,
    more: Readonly<Record<string, unknown>> = {},
  ) => {
    const answer = await admission.admit({
      principal: forward.principal,
      tenant: forward.tenant,
      execution: 'e',
      passage: 'p',
      action: 'a',
      advance: {},
      permissions: [],
      decision: null,
      original: { name, arguments: args },
      effectiveArguments: args,
      definition: adoption(name),
      ...more,
    } as never)
    if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
    return answer.ok
  }
  return { forward, judged, identities, previews, admit, adoption }
}

export const offeredOf = (
  decision: Awaited<ReturnType<Awaited<ReturnType<typeof world>>['admit']>>,
) => {
  if (decision.kind !== 'need-decision') throw new Error(JSON.stringify(decision))
  const detail = JSON.parse(writeJsonText(decision.card.detail!)) as {
    gate?: unknown
    options: { id: string; offered: boolean }[]
  }
  return {
    gate: detail.gate,
    offered: Object.fromEntries(detail.options.map(option => [option.id, option.offered])),
  }
}

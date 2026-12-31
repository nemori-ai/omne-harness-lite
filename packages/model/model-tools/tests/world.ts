import {
  accountCodec,
  organizationCodec,
  tenant,
  type TenantId,
} from '@omne-harness/legal-identity'
import type {
  ModalityRequirement,
  ModelFailure,
  ProfileKind,
  ProfileResolution,
} from '@omne-harness/model-contract'
import type { ModelProfiles } from '@omne-harness/model-contract/provider'
import { resolutionOf } from '@omne-harness/model-contract/testing'
import type { ModelsCallSource } from '../src/index.ts'

function parsed<T>(result: { ok: true; value: T } | { ok: false }): T {
  if (!result.ok) throw new Error('the fixture did not parse')
  return result.value
}
const SUFFIX = 'abcdefghjkmnpqrstvwxyz2345'
export const TENANT: TenantId = tenant(
  parsed(organizationCodec.parse(`org_${SUFFIX}`)),
  parsed(accountCodec.parse(`acc_${SUFFIX}`)),
)

export const REQUIRED: ModalityRequirement = {
  modalities: ['text'],
  source: { owner: 'test', record: 'list-models', revision: '1', digest: '0'.repeat(64) },
}

type Resolved = Extract<ProfileResolution, { kind: 'resolved' }>

/** A profile as Model resolves it: what the list and the facts read, nothing of where it comes from. */
export function resolved(
  kind: ProfileKind,
  route: string,
  over: Partial<Resolved> = {},
  definition: Record<string, unknown> = {},
): ProfileResolution {
  const profile = {
    identity: { kind, scope: { kind: 'factory' }, route },
    adoption: { owner: 'official', name: route, revision: '7', digest: '1'.repeat(64) },
    revision: '7',
    definition: {
      kind,
      suppliers: [{ provider: 'openrouter', model: route }],
      input: ['text'],
      output: ['text'],
      ...definition,
    },
  } as unknown as Resolved['profile']
  return {
    kind: 'resolved',
    profile,
    source: REQUIRED.source,
    selectable: true,
    reasons: [],
    credential: 'available',
    shadowed: [],
    ...over,
  }
}

export function createWorld() {
  const state = {
    profiles: [] as ProfileResolution[],
    failure: null as ModelFailure | null,
    throws: false,
    present: true,
  }
  const profiles: ModelProfiles<unknown> = {
    async list(input) {
      if (state.throws) throw new Error('model is down')
      if (state.failure !== null) return { failure: state.failure }
      const choices = state.profiles.flatMap(choice => {
        const narrowed = resolutionOf(choice, input.required.kind)
        return narrowed === null ? [] : [narrowed]
      })
      return { ok: { choices, selected: null, source: REQUIRED.source } } as never
    },
    async resolve(input) {
      if (state.throws) throw new Error('model is down')
      if (state.failure !== null) return { failure: state.failure }
      const found = state.profiles.find(
        choice =>
          choice.kind === 'resolved' &&
          choice.profile.identity.route === input.route &&
          choice.profile.definition.kind === input.required.kind,
      )
      return { ok: found ?? { kind: 'absent', reason: 'unknown-name' } } as never
    },
  }
  const source = (byProgram = false, course?: string): ModelsCallSource => ({
    principal: { fixture: 'principal' },
    tenant: TENANT,
    call: 'tcall_fixture',
    byProgram,
    course,
    profiles: () => (state.present ? profiles : undefined),
    requirement: REQUIRED,
    runtime: () => undefined,
    requests: () => undefined,
    decisions: () => undefined,
    generations: () => undefined,
    embeddings: () => undefined,
    reranks: () => undefined,
    media: {
      hold: async () => {
        throw new Error('not asked')
      },
    },
    session: async () => 'ses_fixture',
  })
  return { state, source }
}

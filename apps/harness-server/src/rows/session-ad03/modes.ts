import type { PrincipalVerifier } from '@omne-harness/identity'
import { createRuntimeContext } from '@omne-harness/runtime-context'
import {
  decodeScopeRef,
  type ContextBlockKey,
  type RegistrationChange,
  type ScopeRef,
} from '@omne-harness/runtime-context-contract'
import { prepareContextRegistration } from '@omne-harness/session-adapters/cordis'
import { createRuntimeContextAuthority } from '../../entry/runtime-context-trust.ts'
import {
  contextPreparationRecord,
  type ContextCreation,
  type InitialBlock,
} from '../../assembly/session-context-initialization.ts'
import { Service, type Context } from '@deepseek-ai/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  createSessionModesPlugin,
  type SessionModesPluginInput,
} from '@omne-harness/session-adapters/cordis'
import type { SessionAccess, SessionId, SessionRevision } from '@omne-harness/session-contract'
import type { SessionModesPrincipalsService } from '../../entry/session-modes-principals.ts'
import { createTenantBlocks, type BlockStep, type TenantBlocksInput } from './tenant-blocks.ts'

export const sessionModesInstallationKey = 'sessionModesInstallation'
type Producer = ReturnType<typeof createSessionModesPlugin>
type Refreshed = Awaited<ReturnType<Producer['refresh']>>
/** The modes of a tenant, and beside them the blocks other domains and its plugins supply to its session scopes. */
type Mounted = Readonly<{ modes: Producer; blocks: ReturnType<typeof createTenantBlocks> }>
type Sources = Pick<SessionModesPluginInput, 'coordinator' | 'defaultModes' | 'closed'> &
  Readonly<{
    blocks: Pick<TenantBlocksInput, 'standing' | 'taken' | 'withdrawn'>
    principals: Pick<SessionModesPrincipalsService, 'forTenant'>
    verifier: PrincipalVerifier
    recoverSession(
      input: Readonly<{
        tenant: TenantId
        session: SessionId
        scope: ScopeRef
        at?: SessionRevision
      }>,
    ): Promise<Readonly<{ kind: 'ready' | 'absent' | 'unavailable' }>>
  }>

declare module '@deepseek-ai/cordis' {
  interface Context {
    sessionModesInstallation: SessionModesInstallation
  }
}

export class SessionModesInstallation extends Service {
  readonly recoverSession: Sources['recoverSession']
  readonly prepareInitial: (
    input: ContextCreation,
    block: InitialBlock,
  ) => ReturnType<typeof prepareContextRegistration>
  readonly ensure: (tenant: TenantId) => Promise<{ kind: 'ready' | 'unavailable' }>
  readonly refresh: (tenant: TenantId, session: SessionId) => Promise<Refreshed>
  /** Before a step of a session: each supplied block takes the value it has now; answers the contributed blocks to enter or leave the scope. */
  readonly settle: (tenant: TenantId, step: BlockStep) => Promise<readonly RegistrationChange[]>
  readonly readPermissionMode: (
    access: SessionAccess<unknown>,
  ) => ReturnType<Producer['readPermissionMode']>
  readonly readModes: (access: SessionAccess<unknown>) => ReturnType<Producer['readModes']>

  constructor(ctx: Context, sources: Sources) {
    super(ctx, sessionModesInstallationKey)
    const producers = new Map<string, Promise<Mounted | undefined>>()
    let active = true
    ctx.effect(() => () => {
      active = false
      producers.clear()
    })
    const mount = async (tenant: TenantId): Promise<Mounted | undefined> => {
      const principal = sources.principals.forTenant(tenant)
      if (principal === undefined || !active) return undefined
      const modes = createSessionModesPlugin({
        tenant,
        principal,
        coordinator: sources.coordinator,
        defaultModes: sources.defaultModes,
        ...(sources.closed === undefined ? {} : { closed: sources.closed }),
      })
      const warn = (message: string) => ctx.logger('session-ad03-modes').warn(message)
      const { coordinator } = sources
      const blocks = createTenantBlocks(ctx, {
        ...sources.blocks,
        tenant,
        principal,
        coordinator,
        warn,
      })
      const fiber = ctx.plugin(modes)
      try {
        const [stands] = await Promise.all([blocks.ensure(), fiber])
        if (active && stands) return { modes, blocks }
      } catch {
        warn('tenant mode producer could not start')
      }
      await Promise.all([fiber.dispose(), blocks.dispose()])
      return undefined
    }
    const producer = (tenant: TenantId): Promise<Mounted | undefined> => {
      const encoded = tenantCodec.encode(tenant)
      if (!active || !encoded.ok) return Promise.resolve(undefined)
      const key = encoded.value
      const existing = producers.get(key)
      if (existing !== undefined) return existing
      const pending = mount(tenant)
      producers.set(key, pending)
      void pending.then(value => {
        if (value === undefined && producers.get(key) === pending) producers.delete(key)
      })
      return pending
    }
    this.recoverSession = async input => {
      if ((await producer(input.tenant)) === undefined) return { kind: 'unavailable' }
      const result = await sources.recoverSession(input)
      return active ? result : { kind: 'unavailable' }
    }
    this.prepareInitial = async (input, block) => {
      const closed = {
        failure: {
          kind: 'unavailable' as const,
          owner: block.item,
          diagnostic: 'the context installation is closed',
        },
      }
      if (!active) return closed
      const result = await prepareInitial(input, block, sources)
      return active ? result : closed
    }
    this.ensure = async tenant => ({
      kind: (await producer(tenant)) === undefined ? 'unavailable' : 'ready',
    })
    this.refresh = async (tenant, session) => {
      const mounted = await producer(tenant)
      return mounted?.modes.refresh(session) ?? { kind: 'unavailable' }
    }
    this.settle = async (tenant, step) => (await producer(tenant))?.blocks.settle(step) ?? []
    this.readPermissionMode = async access => {
      const mounted = await producer(access.tenant)
      return mounted?.modes.readPermissionMode(access) ?? { kind: 'unavailable' }
    }
    this.readModes = async access => {
      const mounted = await producer(access.tenant)
      return mounted?.modes.readModes(access) ?? { kind: 'unavailable' }
    }
  }
}

/** A system part has no tenant of its own: once verified, the installation prepares as itself. */
async function isSystemPart(verifier: PrincipalVerifier, creator: unknown): Promise<boolean> {
  try {
    const verification = await verifier.verify(creator)
    return verification.kind === 'verified' && verification.principal.kind === 'system'
  } catch {
    return false
  }
}

async function prepareInitial(
  input: ContextCreation,
  block: InitialBlock,
  sources: Sources,
): ReturnType<typeof prepareContextRegistration> {
  const unavailable = () => ({
    failure: {
      kind: 'unavailable' as const,
      owner: block.item,
      diagnostic: 'the initial context preparation is unavailable',
    },
  })
  const principal = sources.principals.forTenant(input.tenant)
  if (principal === undefined) return unavailable()
  const record = contextPreparationRecord(block, input)
  const scope = decodeScopeRef({ ref: record.decision.scope })
  if ('failure' in scope) return unavailable()
  const authority = createRuntimeContextAuthority({ verifier: sources.verifier })
  const temporary = createRuntimeContext({
    trust: {
      authority: {
        holder: (caller, action) =>
          action.kind === 'prepare' && action.change.scope.ref === scope.ok.ref
            ? authority.holder(caller, action)
            : Promise.resolve({ kind: 'refused' }),
        producer: (caller, action) => authority.producer(caller, action),
        reader: async () => ({ kind: 'refused' }),
      },
      bindings: {
        lookup: async requested =>
          requested.ref === scope.ok.ref
            ? { kind: 'bound', tenant: input.tenant }
            : { kind: 'unbound' },
      },
    },
  })
  try {
    // A supplied block is judged against its producer; a stateful one brings its declaration.
    if ('producer' in block) {
      const registered = await temporary.registerProducer<ContextBlockKey>(principal, {
        tenant: input.tenant,
        key: block.item,
        producer: block.producer,
        declaration: block.descriptor,
        scoped: true,
        supply: async () => ({ kind: 'none' }),
      })
      if (registered.kind !== 'registered') return unavailable()
    }
    return await prepareContextRegistration(
      temporary,
      (await isSystemPart(sources.verifier, input.principal)) ? principal : input.principal,
      {
        kind: 'add',
        tenant: input.tenant,
        scope: scope.ok,
        key: block.item,
        creating: true,
        required: true,
        basedOn: block.basedOn,
        bindings: block.bindings,
        parameters: undefined,
        ...('producer' in block ? {} : { declaration: block.descriptor }),
      },
      { commit: record.decision.commit },
    )
  } finally {
    await temporary.close()
  }
}

import type { Context } from '@deepseek-ai/cordis'
import { principalIssuerKey, principalVerifierKey } from '@omne-harness/identity/cordis'
import {
  access,
  tenantCodec,
  workspaceCodec,
  type Access,
  type TenantId,
} from '@omne-harness/legal-identity'
import type { FileWrites } from '@omne-harness/workspace'
import type { InstanceAt, NotReached, WorkspaceFileWrites } from '@omne-harness/workspace-contract'
import { packedBytes, unpackedBytes } from '../../bytes-across.ts'
import {
  createTenantCalls,
  localityKey,
  type Locality,
  type PrincipalCallsOptions,
  type SlotAccess,
  type TenantCalls,
} from '../../locality/index.ts'
import { tenantJobsKey, type TenantJobsService } from '../work-unit/tenant-jobs.ts'
import { unavailable } from './contents-place.ts'

export const FILE_WRITES_TOPIC = 'workspace.file-writes'

type Writes = WorkspaceFileWrites<unknown>
type Op = keyof Writes
/** The operations differ only in what follows the instance, which goes across as it is. */
type Run = (
  caller: Access<unknown>,
  at: InstanceAt,
  ...rest: readonly unknown[]
) => Promise<unknown>

const runOf = (writes: Writes, op: Op) => writes[op] as Run

type Given = Omit<PrincipalCallsOptions<Op>, 'topic' | 'ops'>

function callsOf(given: Given, here: FileWrites<unknown>): TenantCalls<Op> {
  const { locality } = given
  /** Whether this process answers for the tenant. What was asked before it began to, nobody here knows of. */
  async function answersFor(text: string, tenant: TenantId): Promise<boolean> {
    if (locality.selfSlot() === undefined) return true
    const since = (await locality.ownsTenant(text)) ? locality.heldSince(text) : undefined
    if (since !== undefined) here.heldSince(tenant, since)
    return since !== undefined
  }
  const answering = (op: Op) => async (input: SlotAccess) => {
    const text = tenantCodec.encode(input.tenant)
    const workspace = workspaceCodec.parse(String(input['workspace']))
    if (!text.ok || !workspace.ok) return { kind: 'not-permitted' }
    if (!(await answersFor(text.value, input.tenant))) return unavailable('not-the-holder')
    const { at, rest } = unpackedBytes(input['asked']) as {
      at: InstanceAt
      rest: readonly unknown[]
    }
    const caller = access(input.principal, input.tenant)
    return runOf(here, op)(caller, { ...at, workspace: workspace.value }, ...rest)
  }
  return createTenantCalls<Op>({
    ...given,
    topic: FILE_WRITES_TOPIC,
    ops: {
      write: answering('write'),
      fate: answering('fate'),
      sendPart: answering('sendPart'),
      merge: answering('merge'),
    },
  })
}

type Lost = NotReached | Readonly<{ kind: 'unknown' }>

/** What is known of one write is known where it was made, so every call on it goes to the process that holds the tenant. */
export function writesAtHolder(ctx: Context): (here: FileWrites<unknown>) => Writes {
  return here => {
    const held: { calls: TenantCalls<Op> | undefined } = { calls: undefined }
    ctx.inject([localityKey], function fileWritesAtHolder(child) {
      child.effect(() => {
        const calls = callsOf(
          {
            locality: child.get(localityKey) as Locality,
            verifier: () => child.get(principalVerifierKey, false) ?? undefined,
            issuer: () => child.get(principalIssuerKey, false) ?? undefined,
          },
          here,
        )
        held.calls = calls
        return () => {
          if (held.calls === calls) held.calls = undefined
          calls.withdraw()
        }
      }, 'workspace.writes-at-holder')
    })

    ctx.inject([tenantJobsKey], function fileWritesLetGo(child) {
      child.effect(
        () =>
          (child.get(tenantJobsKey) as Pick<TenantJobsService, 'contribute'>).contribute({
            key: FILE_WRITES_TOPIC,
            start(tenant) {
              here.takeUp(tenant)
              return () => here.letGo(tenant)
            },
          }),
        'workspace.writes-let-go',
      )
    })

    function across<K extends Op>(op: K, lost: (diagnostic: string) => Lost): Writes[K] {
      const run: Run = async (caller, at, ...rest) => {
        const { calls } = held
        if (calls === undefined) return runOf(here, op)(caller, at, ...rest)
        const workspace = workspaceCodec.encode(at.workspace)
        if (!workspace.ok) return { kind: 'not-permitted' }
        const { workspace: _named, ...place } = at
        const asked = await calls.call(op, {
          principal: caller.principal,
          tenant: caller.tenant,
          workspace: workspace.value,
          asked: packedBytes({ at: place, rest }),
        })
        switch (asked.kind) {
          case 'answered':
            return asked.answer
          case 'unknown':
            return lost(asked.diagnostic ?? 'no-answer')
          case 'absent':
            return unavailable('no-holder')
          case 'unavailable':
            return unavailable(asked.diagnostic)
        }
      }
      return run as Writes[K]
    }

    return {
      // Its answer did not come back: it may have been made. The others change no file.
      write: across('write', () => ({ kind: 'unknown' })),
      fate: across('fate', unavailable),
      sendPart: across('sendPart', unavailable),
      merge: across('merge', unavailable),
    }
  }
}

import type { ContentBlock } from '@omne-harness/content-block'
import {
  encodeToolInvocationRef,
  resolveToolInvocationRef,
  type Access,
  type InvocationAccess,
  type ToolInvokeOutcome,
} from '@omne-harness/tool-contract'
import type {
  ToolForwardOutcome,
  ToolForwardRuntime,
  ToolForwardSource,
  ToolForwardSourceOutcome,
  ToolProgramRuntime,
  ToolProgramSource,
} from '@omne-harness/tool-contract/provider'
import type { ToolDependencies } from './construction.ts'
import { admitResolvedInvocation } from './runtime-admission.ts'

type Admitting<P, B extends ContentBlock, E> = Pick<
  ToolDependencies<P, B, E>,
  'admissions' | 'reads' | 'instances'
>

/** Hands the call a source bound to the ledger; an unknown binding stays unknown. */
async function admitBound<P, B extends ContentBlock, E>(
  dependencies: Admitting<P, B, E>,
  input: Access<P>,
  bound: ToolForwardSourceOutcome,
): Promise<ToolInvokeOutcome> {
  if (bound.kind === 'association-unknown' || bound.kind === 'rejected') return bound
  if (bound.kind === 'issuance-unknown') {
    const reference = encodeToolInvocationRef({
      ...input,
      call: bound.call,
      admission: bound.admission,
    })
    return 'failure' in reference
      ? { kind: 'association-unknown' }
      : { kind: 'commit-unknown', reference: reference.ok }
  }
  return admitResolvedInvocation(dependencies, { ...input, ...bound })
}

/** The child call of one program position: resolved by its source, then handed to the ledger. */
export function createToolProgramRuntime<P, B extends ContentBlock, E>(
  dependencies: Admitting<P, B, E>,
  source: ToolProgramSource<P>,
): ToolProgramRuntime<P> {
  return {
    async invoke(input) {
      const bound = await source
        .resolve(input)
        .catch(() => ({ kind: 'association-unknown' as const }))
      return admitBound(dependencies, input, bound)
    },
  }
}

export function createToolForwardRuntime<P, B extends ContentBlock, E>(
  dependencies: Admitting<P, B, E>,
  source: ToolForwardSource<P>,
): ToolForwardRuntime<P> {
  type Found = Awaited<ReturnType<typeof source.lookup>>
  const resumed = async (input: InvocationAccess<P>, found: Found): Promise<ToolForwardOutcome> => {
    if ('failure' in found)
      return found.failure.kind === 'commit-unknown'
        ? { kind: 'association-unknown' }
        : { kind: 'rejected', failure: found.failure }
    if (found.ok.kind === 'not-executed') return found.ok
    if (found.ok.kind === 'unresolved') return { kind: 'association-unknown' }
    return admitBound(dependencies, input, { kind: 'bound', ...found.ok.binding })
  }
  /** Whether the place was sealed: it was not when a target took it meanwhile, or when it cannot be written. */
  const isSealed = async ({ reference, tenant }: InvocationAccess<P>): Promise<boolean> => {
    const parent = resolveToolInvocationRef(reference, tenant)
    if ('failure' in parent) return false
    return (await source.leave?.({ tenant, call: parent.ok.call })) === 'not-executed'
  }
  return {
    async invoke(input) {
      try {
        const bound = await source.resolve(input)
        return bound.kind === 'not-executed' ? bound : await admitBound(dependencies, input, bound)
      } catch {
        return { kind: 'association-unknown' }
      }
    },
    async resume(input) {
      try {
        const found = await source.lookup(input)
        if ('failure' in found || found.ok.kind !== 'unresolved' || !found.ok.ended)
          return await resumed(input, found)
        if (await isSealed(input)) return { kind: 'not-executed' }
        return await resumed(input, await source.lookup(input))
      } catch {
        return { kind: 'association-unknown' }
      }
    },
    presented(parent) {
      source.presented?.(parent)
    },
    received: given => source.received(given),
    leave: async parent => (await source.leave?.(parent)) ?? 'untold',
    undecided(parent) {
      source.undecided?.(parent)
    },
  }
}

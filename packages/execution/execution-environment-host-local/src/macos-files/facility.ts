import {
  fileEffects,
  type FacilityResult,
  type FileEffect,
  type FileRequest,
  type FilesScope,
  type FileSystemFacility,
  type HandleGeneration,
  type ObjectToken,
  type ScopedFileOperation,
} from '@omne-harness/execution-environment-contract'
import { createPagedTree, describeMetadata, type NativeTree } from '../file-search/paged-tree.ts'
import type { HostFilesLimits } from '../host-file-tree.ts'
import { failed, reject } from '../host-paths.ts'
import type { RootAt } from '../scope-fences.ts'
import { createMacosPaths, requestRefusal, type MacosRootIdentity } from './paths.ts'
import type { NativeInput } from './protocol.ts'
import { filesHelper, invoke } from './transport.ts'
import { lacking, type Diagnose } from './unavailable.ts'

type Files = Pick<
  FileSystemFacility<unknown>,
  'read' | 'stat' | 'write' | 'list' | 'search' | 'mkdir' | 'remove' | 'move' | 'copy'
>
type Described = ReturnType<typeof describeMetadata>

function snapshot<R extends FileRequest<unknown>>(request: R): R {
  return {
    ...request,
    named: request.named === null ? null : { ...request.named },
    binding: { ...request.binding },
  }
}

type NativeScope = Readonly<{
  endpoints: Readonly<Record<FileEffect, ReturnType<typeof createMacosPaths>>>
  rooted(effect: FileEffect): boolean
  prerequisite(): Promise<boolean>
  diagnose: Diagnose
}>

/** The native call of one request: its path by the root of its effect, a target by the root of the target's. */
function nativeRunner(at: NativeScope) {
  return async <T = never>(
    request: FileRequest<unknown>,
    operation: Exclude<NativeInput['operation'], 'observe'> & ScopedFileOperation,
    extra: Partial<NativeInput> = {},
    target?: Readonly<{ path: string; named: ObjectToken | null; effect: FileEffect }>,
    original?: () => Promise<FacilityResult<T>>,
  ) => {
    const effect = fileEffects[operation].path
    const fallback = !at.rooted(effect) ? original : undefined
    if (fallback && (!request.observeDirectory || (await filesHelper()).kind !== 'ready'))
      return fallback()
    const refusal = requestRefusal(request)
    if (refusal !== undefined) return failed(request.requestId, refusal, 'unresolved')
    if (target !== undefined) {
      const rejected = requestRefusal({ ...request, ...target })
      if (rejected !== undefined) return failed(request.requestId, rejected, 'notFound')
    }
    const missing =
      ['read', 'stat', 'list'].includes(operation) || (operation === 'write' && !extra.create)
        ? 'unresolved'
        : 'notFound'
    const source = await at.endpoints[effect](
      request.path,
      operation === 'mkdir' && extra.recursive,
      operation === 'list',
      fallback !== undefined,
    )
    const lacks = (source: 'prerequisite' | 'helper' | 'root') =>
      lacking(at.diagnose, source, operation, request.requestId)
    if (!source.ok && fallback) return fallback()
    if (!source.ok && source.failure === 'unavailable') return lacks('root')
    if (!source.ok) return failed(request.requestId, source.failure, missing)
    const destination =
      target === undefined ? undefined : await at.endpoints[target.effect](target.path)
    if (destination !== undefined && !destination.ok && destination.failure === 'unavailable')
      return lacks('root')
    if (destination !== undefined && !destination.ok)
      return failed(request.requestId, destination.failure, 'notFound')
    if (
      (at.rooted(effect) || !['read', 'stat', 'write'].includes(operation)) &&
      !(await at.prerequisite())
    )
      return lacks('prerequisite')
    const result = await invoke({
      ...source.value,
      ...(request.observeDirectory && (!at.rooted(effect) || (target && !at.rooted(target.effect)))
        ? { observeDirectory: true as const }
        : {}),
      named: request.named?.token ?? '',
      path: request.path,
      rooted: at.rooted(effect),
      operation,
      ...extra,
      ...(destination?.ok
        ? {
            targetRoot: destination.value.root,
            expectedTargetRoot: destination.value.expectedRoot,
            targetSegments: destination.value.segments,
            targetRooted: target !== undefined && at.rooted(target.effect),
            targetNamed: target?.named?.token ?? '',
          }
        : {}),
    })
    if (result === 'unavailable') return lacks('helper')
    if (typeof result === 'string') return failed(request.requestId, result, missing)
    const directories = [
      at.rooted(effect) ? undefined : result.directory,
      target && !at.rooted(target.effect) ? result.targetDirectory : undefined,
    ].filter(path => path !== undefined)
    return { ...result, visits: directories.length ? { verifiedDirectories: directories } : {} }
  }
}

type MacosFilesOptions = Readonly<{
  rootIdentity: Readonly<Record<FileEffect, RootAt<MacosRootIdentity> | undefined>>
  limits: HostFilesLimits
  scope: FilesScope
  unbounded: Pick<Files, 'read' | 'write' | 'stat'>
  prerequisite(): Promise<boolean>
  issue(object: ObjectToken): HandleGeneration
  diagnose?: Diagnose
}>

export function createMacosFiles(options: MacosFilesOptions): Files {
  const roots = options.rootIdentity
  const described = describeMetadata(options.issue)
  const { identity } = described
  const run = nativeRunner({
    endpoints: { read: createMacosPaths(roots.read), write: createMacosPaths(roots.write) },
    rooted: effect => roots[effect] !== undefined,
    prerequisite: options.prerequisite,
    diagnose: options.diagnose,
  })
  const changed = async (
    original: Parameters<Files['move']>[0] | Parameters<Files['copy']>[0],
    operation: 'move' | 'copy',
  ) => {
    const request = snapshot(original)
    const target = {
      ...request.target,
      named: request.target.named === null ? null : { ...request.target.named },
      effect: fileEffects[operation].target,
    }
    const result = await run(
      request,
      operation,
      { version: request.expectedVersion ?? null, replace: request.replace },
      target,
    )
    if ('kind' in result) return result
    return {
      kind: 'done' as const,
      ...result.visits,
      requestId: request.requestId,
      value: {
        source: { token: result.source ?? result.info.token },
        target: identity(result.info),
      },
    }
  }
  return {
    ...basicFiles(run, options, described),
    ...createPagedTree(nativeTree(run, options), options),
    async mkdir(original) {
      const request = snapshot(original)
      const result = await run(request, 'mkdir', { recursive: request.parents })
      return 'kind' in result
        ? result
        : {
            kind: 'done',
            ...result.visits,
            requestId: request.requestId,
            value: identity(result.info),
          }
    },
    async remove(original) {
      const request = snapshot(original)
      const result = await run(request, 'remove', {
        recursive: request.recursive,
        version: request.expectedVersion ?? null,
      })
      return 'kind' in result
        ? result
        : {
            kind: 'done',
            ...result.visits,
            requestId: request.requestId,
            value: { removed: { token: result.info.token } },
          }
    },
    move: request => changed(request, 'move'),
    copy: request => changed(request, 'copy'),
  }
}

function basicFiles(
  run: ReturnType<typeof nativeRunner>,
  options: MacosFilesOptions,
  { identity, information }: Described,
): Pick<Files, 'read' | 'stat' | 'write'> {
  const roots = options.rootIdentity
  return {
    async read(original) {
      const request = snapshot(original)
      const offset = request.offsetBytes ?? 0,
        limit = request.limitBytes ?? -1
      if (
        !Number.isSafeInteger(offset) ||
        offset < 0 ||
        (request.limitBytes !== undefined && (!Number.isSafeInteger(limit) || limit < 0))
      )
        return reject(request.requestId, 'invalidInput')
      const result = await run(
        request,
        'read',
        { offset, limit, trailingSlash: request.path.endsWith('/') },
        undefined,
        () => options.unbounded.read(request),
      )
      if ('kind' in result) return result
      const bytes = Uint8Array.from(Buffer.from(result.bytes, 'base64'))
      return {
        kind: 'done',
        ...result.visits,
        requestId: request.requestId,
        value: {
          ...identity(result.info),
          bytes,
          nextOffsetBytes: offset + bytes.length,
          eof: result.eof,
        },
      }
    },
    async stat(original) {
      const request = snapshot(original)
      const result = await run(
        request,
        'stat',
        { trailingSlash: request.path.endsWith('/') },
        undefined,
        () => options.unbounded.stat(request),
      )
      return 'kind' in result
        ? result
        : {
            kind: 'done',
            ...result.visits,
            requestId: request.requestId,
            value: information(result.info),
          }
    },
    async write(original) {
      const request = { ...snapshot(original), bytes: Uint8Array.from(original.bytes) }
      if (
        request.mode === 'create' &&
        (request.expectedVersion !== undefined || request.path.endsWith('/'))
      )
        return reject(request.requestId, 'invalidInput')
      const result = await run(
        request,
        'write',
        {
          version: request.expectedVersion ?? null,
          create: request.mode === 'create',
          bytes: Buffer.from(request.bytes).toString('base64'),
          trailingSlash: request.path.endsWith('/'),
        },
        undefined,
        () => options.unbounded.write(request),
      )
      return 'kind' in result
        ? result
        : {
            kind: 'done',
            ...result.visits,
            requestId: request.requestId,
            value: {
              ...identity(result.info),
              ...(roots.write
                ? {
                    writeEffect:
                      request.mode === 'create' ? ('created' as const) : ('replaced' as const),
                  }
                : {}),
            },
          }
    },
  }
}

function nativeTree(
  run: ReturnType<typeof nativeRunner>,
  options: Pick<MacosFilesOptions, 'unbounded'>,
): NativeTree {
  return {
    async page(request, window) {
      const result = await run(request, 'list', window)
      if ('kind' in result) return result
      const { info, entries, next, visits } = result
      return { kind: 'page', info, entries, more: next >= 0, visits }
    },
    async content(request, limit) {
      const ask = { offset: 0, limit, trailingSlash: false }
      const whole = { ...request, limitBytes: limit }
      const result = await run(request, 'read', ask, undefined, () => options.unbounded.read(whole))
      if (!('kind' in result))
        return { kind: 'content', bytes: Buffer.from(result.bytes, 'base64'), eof: result.eof }
      return result.kind === 'done' ? { kind: 'content', ...result.value } : result
    },
  }
}

import { requestOf } from './author-requests.ts'
import { attachedTerminals } from './attached-terminals.ts'
import { boundFiles } from './author-files.ts'
import { directoryObserver, rememberDirectoryObserver } from './directory-visits.ts'
import { touchingFiles } from './touching-files.ts'
import { createFileTouches, rememberFileTouches } from './file-touches.ts'
import type { SeenContents } from './seen-contents.ts'
import { createSeenFiles, type SeenFilesSource } from './seen-files.ts'
import type { SeenFiles } from '@omne-harness/tool-definitions'
import type {
  CommandFacility,
  CommandRetention,
  Containment,
  EnvironmentBinding,
  EnvironmentFacilities,
  EnvironmentLease,
  FacilityDescriptor,
  FacilityKey,
  FacilityRequest,
  FacilityResult,
  FileSystemFacility,
  FilesScope,
  ObjectToken,
  OriginRef,
  ProgramFacility,
  ProgramRunRequest,
  TerminalFacility,
  TerminalRef,
  TerminalRetention,
} from '@omne-harness/execution-environment-contract'
import { fail, type Outcome } from '@omne-harness/operation-result'
import {
  pinnedFiles,
  type ConsumerRef,
  type ToolCallDirectory,
  type ToolFailure,
} from '@omne-harness/tool-contract'
import type {
  AdmittedDirectory,
  CallAccess,
  FileComparers,
  ToolMediaReader,
  ToolMediaSink,
  ToolMediaStore,
} from '@omne-harness/tool-contract/provider'

type Unnamed<E> = E extends unknown ? Omit<E, 'named'> : never
type BusinessRequest<T> = T extends { readonly entries: readonly (infer E)[] }
  ? Omit<T, keyof FacilityRequest<unknown> | 'entries'> & {
      readonly entries: readonly Unnamed<E>[]
    }
  : T extends { readonly target: infer Target }
    ? Omit<T, keyof FacilityRequest<unknown> | 'named' | 'target'> & {
        readonly target: Omit<Target, 'named'>
      }
    : Omit<T, keyof FacilityRequest<unknown> | 'named'>

export type AuthorFacility<F> = {
  readonly [K in keyof F]: NonNullable<F[K]> extends (request: infer R) => infer Result
    ? (request: BusinessRequest<R>) => Result
    : never
}
export type EnvironmentFacts = Readonly<{
  system: string
  release: string
  architecture: string
  facilities: readonly FacilityKey[]
}>
export type ToolEnvironmentValue = Readonly<{
  files: Omit<AuthorFacility<FileSystemFacility<unknown>>, 'listKept' | 'readKept'>
  command: Omit<AuthorFacility<CommandFacility<unknown>>, 'retention' | 'containment'> & {
    readonly retention?: AuthorFacility<CommandRetention<unknown>>
    readonly containment?: Containment
  }
  terminal: Omit<AuthorFacility<TerminalFacility<unknown>>, 'retention'> & {
    readonly retention?: AuthorFacility<TerminalRetention<unknown>>
    isLost(terminal: TerminalRef): boolean
  }
  facts: EnvironmentFacts & Readonly<{ os: string; layer?: string }>
  media: ToolMediaSink
  reader?: ToolMediaReader
  seen?: SeenFiles
  comparers?: FileComparers
  /** A facility of the placement bound by its descriptor; an operation of one the placement lacks answers `unavailable`. */
  device<K extends FacilityKey>(
    descriptor: FacilityDescriptor<K>,
  ): AuthorFacility<EnvironmentFacilities[K]>
  program: Readonly<{
    run(
      request: Omit<ProgramRunRequest<unknown>, keyof FacilityRequest<unknown>>,
    ): ReturnType<ProgramFacility<unknown>['run']>
  }>
  /** Where the call works by default: the directory pinned in its request. Absent: it has none. */
  directory?: string
  noDirectory?: string
  /** The files scope pinned with the directory; absent when none was: a session with no workspace. */
  scope?: FilesScope
  sealed?: true
}>
export interface FileObjectNaming<P> {
  name(
    input: CallAccess<P> &
      Readonly<{
        origin: OriginRef
        binding: EnvironmentBinding
        operation: keyof FileSystemFacility<P>
        path: string
        role: 'object' | 'parent' | 'ancestor'
        requestId: string
      }>,
  ): Promise<Outcome<ObjectToken, ToolFailure>>
}
export type AuthorEnvironmentInput<P> = Readonly<{
  access: CallAccess<P>
  origin: OriginRef
  lease: EnvironmentLease
  naming: FileObjectNaming<P>
  facts: EnvironmentFacts
  /** The provider that stores products, taken anew at each put; absent while none is installed. */
  media: () => ToolMediaStore<P> | undefined
  reader?: (media: ToolMediaSink) => ToolMediaReader
  observe?: Readonly<{ directories?: boolean; files?: boolean }>
  seenFiles?: Readonly<{ source: SeenFilesSource<P>; contents: SeenContents }>
  comparers?: FileComparers
  directory?: ToolCallDirectory
  standing?: AdmittedDirectory['standing']
}>

/** The default directory of the author is the directory pinned in the request: one pinned value. */
export function createAuthorEnvironment<P>(input: AuthorEnvironmentInput<P>): ToolEnvironmentValue {
  const { observe, seenFiles } = input
  const { kind } = input.lease.placement.binding
  const pinnedHere =
    kind === 'host_machine' || kind === 'stateless_sandbox' ? input.directory : undefined
  const observer = directoryObserver(observe?.directories ? pinnedHere : undefined)
  const touches = createFileTouches(observe?.files ? pinnedHere : undefined, seenFiles?.contents)
  const media = productSink(input)
  const { files, look } = touchingFiles(
    boundFiles(input, observer, observer.enabled || touches.enabled),
    touches,
  )
  const { access } = input
  const { source, contents } = seenFiles ?? {}
  const value = {
    ...boundFacilities(input, observer, files),
    ...(observe?.files
      ? { seen: createSeenFiles({ access, look, touches, source, contents }) }
      : {}),
    media,
    ...(input.reader === undefined ? {} : { reader: input.reader(media) }),
    ...(input.comparers === undefined ? {} : { comparers: input.comparers }),
    device: <K extends FacilityKey>(descriptor: FacilityDescriptor<K>) =>
      boundDevice(input, descriptor),
    program: boundProgram(input),
  }
  const pinned = input.directory
  const environment =
    pinned === undefined
      ? Object.freeze(value)
      : Object.freeze({
          ...value,
          ...(pinned.path === null ? { noDirectory: pinned.why } : { directory: pinned.path }),
          ...(pinned.files === undefined ? {} : { scope: pinned.files }),
          ...(pinned.sealed === undefined ? {} : { sealed: pinned.sealed }),
        })
  rememberDirectoryObserver(environment, observer)
  rememberFileTouches(environment, touches)
  return environment
}

export const TOOL_PRODUCT_OWNER = '@omne-harness/tool-host-local/products'
export const toolProductHolder = (call: string): ConsumerRef => ({
  owner: TOOL_PRODUCT_OWNER,
  work: call,
  position: 'result',
  purpose: 'product',
})

/** The author names a media type and bytes, or a reference; the tenant and the holder are those of this call. */
function productSink<P>(input: AuthorEnvironmentInput<P>): ToolMediaSink {
  const { principal, tenant, call } = input.access
  const holder = toolProductHolder(call)
  const through = async (
    operation: string,
    act: (store: ToolMediaStore<P>) => ReturnType<ToolMediaSink['put']>,
  ): ReturnType<ToolMediaSink['put']> => {
    const store = input.media()
    if (store === undefined)
      return fail({
        kind: 'unavailable',
        operation,
        reason: 'no provider stores products on this host',
      })
    try {
      return await act(store)
    } catch {
      return fail({ kind: 'unknown', operation, reason: 'the store did not answer' })
    }
  }
  return Object.freeze({
    put: ({ mediaType, bytes, declaredBytes }) =>
      through('media.put', store =>
        store.put({
          principal,
          tenant,
          holder,
          mediaType,
          bytes,
          ...(declaredBytes === undefined ? {} : { declaredBytes }),
        }),
      ),
    hold: ({ ref }) =>
      through('media.hold', store => store.hold({ principal, tenant, holder, ref })),
    read: async ({ ref }) => {
      const store = input.media()
      if (store === undefined)
        return fail({
          kind: 'unavailable',
          operation: 'media.read',
          reason: 'no provider keeps media on this host',
        })
      try {
        return await store.read({ principal, tenant, ref })
      } catch {
        return fail({
          kind: 'unavailable',
          operation: 'media.read',
          reason: 'media did not answer',
        })
      }
    },
  } satisfies ToolMediaSink)
}

function boundDevice<P, K extends FacilityKey>(
  input: AuthorEnvironmentInput<P>,
  descriptor: FacilityDescriptor<K>,
): AuthorFacility<EnvironmentFacilities[K]> {
  const bound: Record<string, unknown> = {}
  for (const op of descriptor.operations) {
    bound[op] = async (request: unknown) => {
      const common = requestOf(input)
      const facility = input.lease.facility(descriptor.key) as
        | Record<string, (asked: unknown) => Promise<unknown>>
        | undefined
      const perform = facility?.[op]
      return perform === undefined
        ? { kind: 'rejected', requestId: common.requestId, reason: 'unavailable' }
        : perform({ ...common, ...(request as object) })
    }
  }
  return Object.freeze(bound) as AuthorFacility<EnvironmentFacilities[K]>
}

function boundProgram<P>(input: AuthorEnvironmentInput<P>): ToolEnvironmentValue['program'] {
  return Object.freeze({
    async run(request) {
      const common = requestOf(input)
      const facility = input.lease.facility('program')
      return facility
        ? facility.run({ ...request, ...common })
        : ({ kind: 'rejected', requestId: common.requestId, reason: 'unavailable' } as const)
    },
  } satisfies ToolEnvironmentValue['program'])
}

function boundFacilities<P>(
  input: AuthorEnvironmentInput<P>,
  observer: ReturnType<typeof directoryObserver>,
  files: ToolEnvironmentValue['files'],
): Omit<ToolEnvironmentValue, 'media' | 'device' | 'program'> {
  const base = () => requestOf(input)
  const absent = (requestId: string): FacilityResult<never> => ({
    kind: 'rejected',
    requestId,
    reason: 'unavailable',
  })
  type RetentionRequest<O extends keyof CommandRetention<unknown>> = BusinessRequest<
    Parameters<NonNullable<CommandRetention<unknown>[O]>>[0]
  >
  const offered = input.lease.facility('command')
  const containment = offered?.containment
  const command: ToolEnvironmentValue['command'] = {
    ...(containment === undefined ? {} : { containment }),
    ...(offered?.retention === undefined
      ? {}
      : {
          retention: Object.freeze({
            async list(request: RetentionRequest<'list'>) {
              const common = base()
              const retention = input.lease.facility('command')?.retention
              return retention
                ? retention.list({ ...request, ...common })
                : absent(common.requestId)
            },
            ...(offered.retention.stop === undefined
              ? {}
              : {
                  async stop(request: RetentionRequest<'stop'>) {
                    const common = base()
                    const retention = input.lease.facility('command')?.retention
                    return retention?.stop
                      ? retention.stop({ ...request, ...common })
                      : absent(common.requestId)
                  },
                }),
            ...(offered.retention.output === undefined
              ? {}
              : {
                  async output(request: RetentionRequest<'output'>) {
                    const common = base()
                    const retention = input.lease.facility('command')?.retention
                    return retention?.output
                      ? retention.output({ ...request, ...common })
                      : absent(common.requestId)
                  },
                }),
          }),
        }),
    async start(request) {
      const common = base()
      const facility = input.lease.facility('command')
      if (!facility) return absent(common.requestId)
      const result = await facility.start({ ...request, ...common })
      if (result.kind === 'done')
        for (const path of result.verifiedDirectories ?? []) observer.observed(path)
      return result
    },
  }
  const { directory, standing = directory?.roots ?? [] } = input
  const terminals = attachedTerminals(standing, directory && pinnedFiles(directory))
  const terminal: ToolEnvironmentValue['terminal'] = {
    isLost: terminals.isLost,
    ...(input.lease.facility('terminal')?.retention === undefined
      ? {}
      : {
          retention: Object.freeze({
            async attach(
              request: BusinessRequest<Parameters<TerminalRetention<unknown>['attach']>[0]>,
            ) {
              const common = base()
              const retention = input.lease.facility('terminal')?.retention
              if (!retention) return absent(common.requestId)
              const answer = await retention.attach({ ...request, ...common })
              if (answer.kind === 'done') terminals.attached(answer.value)
              return answer
            },
            async detach(
              request: BusinessRequest<Parameters<TerminalRetention<unknown>['detach']>[0]>,
            ) {
              const common = base()
              const retention = input.lease.facility('terminal')?.retention
              return retention
                ? retention.detach({ ...request, ...common })
                : absent(common.requestId)
            },
          }),
        }),
    async create(request) {
      const common = base()
      const facility = input.lease.facility('terminal')
      if (!facility) return absent(common.requestId)
      const result = await facility.create({ ...request, ...terminals.openedWith, ...common })
      if (result.kind === 'done')
        for (const path of result.verifiedDirectories ?? []) observer.observed(path)
      return result
    },
    async execute(request) {
      const common = base()
      const facility = input.lease.facility('terminal')
      if (!facility) return absent(common.requestId)
      if (!terminals.takesCommands(request.terminal))
        return { kind: 'rejected', requestId: common.requestId, reason: 'notAuthorized' }
      const result = await facility.execute({ ...request, ...common })
      if (result.kind !== 'done') return result
      for (const path of result.verifiedDirectories ?? []) observer.observed(path)
      const handle = result.value
      return {
        ...result,
        value: {
          ...handle,
          result: handle.result.then(outcome => {
            if (outcome.kind === 'completed' && outcome.observedCwd !== undefined)
              observer.observed(outcome.observedCwd)
            return outcome
          }),
        },
      }
    },
    async close(request) {
      const common = base()
      const facility = input.lease.facility('terminal')
      return facility ? facility.close({ ...request, ...common }) : absent(common.requestId)
    },
    async list(request) {
      const common = base()
      const facility = input.lease.facility('terminal')
      return facility ? facility.list({ ...request, ...common }) : absent(common.requestId)
    },
  }
  return Object.freeze({
    files: Object.freeze(files),
    command: Object.freeze(command),
    terminal: Object.freeze(terminal),
    facts: Object.freeze({
      ...input.facts,
      os: input.facts.system,
      layer: input.lease.placement.binding.kind,
      facilities: Object.freeze([...input.facts.facilities]),
    }),
  })
}

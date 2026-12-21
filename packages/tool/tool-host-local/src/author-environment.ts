import { requestOf } from './author-requests.ts'
import { boundFiles } from './author-files.ts'
import { directoryObserver, rememberDirectoryObserver } from './directory-visits.ts'
import type { CommandFacility, CommandRetention, Containment, EnvironmentBinding, EnvironmentLease, FacilityKey, FacilityRequest, FacilityResult, FileSystemFacility, FilesScope, ObjectToken, OriginRef, ProgramFacility, ProgramRunRequest, ScreenFacility, TerminalFacility, TerminalRetention } from '@omne-harness/execution-environment-contract'
import type { BrowserFacility } from '@omne-harness/browser-contract'
import { fail, type Outcome } from '@omne-harness/operation-result'
import type { ConsumerRef, ToolCallDirectory, ToolFailure } from '@omne-harness/tool-contract'
import type {
  CallAccess,
  ToolMediaReader,
  ToolMediaSink,
  ToolMediaStore,
} from '@omne-harness/tool-contract/provider'

type BusinessRequest<T> = T extends { readonly entries: readonly (infer E)[] }
  ? Omit<T, keyof FacilityRequest<unknown> | 'entries'> & {
      readonly entries: readonly Omit<E, 'named'>[]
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
  files: AuthorFacility<FileSystemFacility<unknown>>
  command: Omit<AuthorFacility<CommandFacility<unknown>>, 'retention' | 'containment'> & {
    readonly retention?: AuthorFacility<CommandRetention<unknown>>
    readonly containment?: Containment
  }
  terminal: Omit<AuthorFacility<TerminalFacility<unknown>>, 'retention'> & {
    readonly retention?: AuthorFacility<TerminalRetention<unknown>>
  }
  facts: EnvironmentFacts & Readonly<{ os: string }>
  media: ToolMediaSink
  reader?: ToolMediaReader
  screen: AuthorFacility<ScreenFacility<unknown>>
  browser: AuthorFacility<BrowserFacility<unknown>>
  program: Readonly<{
    run(
      request: Omit<ProgramRunRequest<unknown>, keyof FacilityRequest<unknown>>,
    ): ReturnType<ProgramFacility<unknown>['run']>
  }>
  /** Where the call works by default: the directory pinned in its request. Absent: it has none. */
  directory?: string
  /** The files scope pinned with the directory; absent when none was: a session with no workspace. */
  scope?: FilesScope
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
  reportDirectoryVisits?: boolean
  directory?: ToolCallDirectory
}>

/** The default directory of the author is the directory pinned in the request: one pinned value. */
export function createAuthorEnvironment<P>(input: AuthorEnvironmentInput<P>): ToolEnvironmentValue {
  const observer = directoryObserver(
    input.reportDirectoryVisits && input.lease.placement.binding.kind === 'host_machine'
      ? input.directory
      : undefined,
  )
  const media = productSink(input)
  const value = {
    ...boundFacilities(input, observer),
    media,
    ...(input.reader === undefined ? {} : { reader: input.reader(media) }),
    screen: boundScreen(input),
    browser: boundBrowser(input),
    program: boundProgram(input),
  }
  const pinned = input.directory
  const environment =
    pinned === undefined
      ? Object.freeze(value)
      : Object.freeze({
          ...value,
          directory: pinned.path,
          ...(pinned.files === undefined ? {} : { scope: pinned.files }),
        })
  rememberDirectoryObserver(environment, observer)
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

/** The screen of the placement of this call; a placement without one answers unavailable. */
function boundScreen<P>(input: AuthorEnvironmentInput<P>): ToolEnvironmentValue['screen'] {
  const over = async <T>(
    perform: (facility: ScreenFacility<unknown>, common: FacilityRequest<P>) => Promise<T>,
  ) => {
    const common = requestOf(input)
    const facility = input.lease.facility('screen')
    return facility
      ? perform(facility, common)
      : ({ kind: 'rejected', requestId: common.requestId, reason: 'unavailable' } as const)
  }
  return Object.freeze({
    list: () => over((facility, common) => facility.list(common)),
    capture: ({ screen, region }) =>
      over((facility, common) => facility.capture({ ...common, screen, region })),
  } satisfies ToolEnvironmentValue['screen'])
}

function boundBrowser<P>(input: AuthorEnvironmentInput<P>): ToolEnvironmentValue['browser'] {
  const over = async <T>(
    perform: (facility: BrowserFacility<unknown>, common: FacilityRequest<P>) => Promise<T>,
  ) => {
    const common = requestOf(input)
    const facility = input.lease.facility('browser')
    return facility
      ? perform(facility, common)
      : ({ kind: 'rejected', requestId: common.requestId, reason: 'unavailable' } as const)
  }
  return Object.freeze({
    open: request => over((facility, common) => facility.open({ ...common, ...request })),
    find: request => over((facility, common) => facility.find({ ...common, ...request })),
    read: request => over((facility, common) => facility.read({ ...common, ...request })),
    act: request => over((facility, common) => facility.act({ ...common, ...request })),
    shot: request => over((facility, common) => facility.shot({ ...common, ...request })),
    tabs: request => over((facility, common) => facility.tabs({ ...common, ...request })),
    give: request => over((facility, common) => facility.give({ ...common, ...request })),
    takeBack: request => over((facility, common) => facility.takeBack({ ...common, ...request })),
    signInFacts: request =>
      over((facility, common) => facility.signInFacts({ ...common, ...request })),
  } satisfies ToolEnvironmentValue['browser'])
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
): Omit<ToolEnvironmentValue, 'media' | 'screen' | 'browser' | 'program'> {
  const base = () => requestOf(input)
  const absent = (requestId: string): FacilityResult<never> => ({
    kind: 'rejected',
    requestId,
    reason: 'unavailable',
  })
  const files = boundFiles(input, observer)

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
  const terminal: ToolEnvironmentValue['terminal'] = {
    ...(input.lease.facility('terminal')?.retention === undefined
      ? {}
      : {
          retention: Object.freeze({
            async attach(
              request: BusinessRequest<Parameters<TerminalRetention<unknown>['attach']>[0]>,
            ) {
              const common = base()
              const retention = input.lease.facility('terminal')?.retention
              return retention
                ? retention.attach({ ...request, ...common })
                : absent(common.requestId)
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
      const result = await facility.create({ ...request, ...common })
      if (result.kind === 'done')
        for (const path of result.verifiedDirectories ?? []) observer.observed(path)
      return result
    },
    async execute(request) {
      const common = base()
      const facility = input.lease.facility('terminal')
      if (!facility) return absent(common.requestId)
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
      facilities: Object.freeze([...input.facts.facilities]),
    }),
  })
}

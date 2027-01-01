export {
  ToolFileComparersService,
  toolFileComparersKey,
  toolFileComparersPlugin,
} from './file-comparers.ts'
import { heldPoint } from '@omne-harness/assets'
import { type Context, type Fiber, Service } from '@deepseek-ai/cordis'
import type { ContentBlock } from '@omne-harness/content-block'
import { fail, type Outcome } from '@omne-harness/operation-result'
import type { Access, TenantId } from '@omne-harness/legal-identity'
import {
  type ConsumerRef,
  type DurableEvidence,
  type SourceLayer,
  type ToolCallId,
  type ToolCatalog,
  type ToolReleaseDetails,
  type ToolRevision,
  type ToolResultReceiver,
  type ToolRuntime,
} from '@omne-harness/tool-contract'
import { declare, deployment, list, type Contract, type Scope } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { Plugin } from '@deepseek-ai/cordis'
import {
  describedAdoption,
  isToolSourcePrefix,
  TOOL_ENTRY_SOURCES_POINT,
  type ToolEntrySource,
  type ResultPolicy,
  type ToolAccounts,
  type ToolAuthority,
  type ToolBindingKey,
  type ToolBindingRegistry,
  type ToolBindingScope,
  type ToolBindings,
  type ProgramActionAdmission,
  type ToolChildren,
  type ToolClock,
  type ToolCommands,
  type ToolDecisionBridge,
  type ToolDirectory,
  type ToolEnvironment,
  type ToolInstanceHost,
  type ToolMediaStore,
  type ToolLoader,
  type ToolOffloader,
  type ToolReads,
  type ToolResourceResponses,
  type ToolStartAuthority,
  type ToolStartFence,
  type ToolShape,
} from '@omne-harness/tool-contract/provider'

type CordisFiberState = typeof import('@deepseek-ai/cordis').FiberState
const LOADING = 1 satisfies CordisFiberState['LOADING']
const ACTIVE = 2 satisfies CordisFiberState['ACTIVE']

function isLive(fiber: Fiber): boolean {
  return fiber.uid !== null && (fiber.state === LOADING || fiber.state === ACTIVE)
}

type ResultReceiverEntry<P, B extends ContentBlock> = Readonly<{
  receiver: ToolResultReceiver<P, B>
  fiber: Fiber
}>

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolRuntimeService<P, B extends ContentBlock>
  extends Service
  implements ToolRuntime<P, B>
{
  static readonly provide = 'toolRuntime'
  private readonly resultReceivers = new Map<string, ResultReceiverEntry<P, B>>()
  constructor(ctx: Context) {
    super(ctx, ToolRuntimeService.provide)
  }

  registerResultReceiver(
    owner: ConsumerRef['owner'],
    receiver: ToolResultReceiver<P, B>,
  ): () => void {
    const fiber = this.ctx.fiber
    const held = this.resultReceivers.get(owner)
    if (held !== undefined && isLive(held.fiber))
      throw new Error(`a result receiver is already registered for the consumer owner ${owner}`)
    const dispose = this.ctx.effect(() => {
      const entry: ResultReceiverEntry<P, B> = { receiver, fiber }
      this.resultReceivers.set(owner, entry)
      return () => {
        if (this.resultReceivers.get(owner) === entry) this.resultReceivers.delete(owner)
      }
    }, 'toolRuntime.registerResultReceiver')
    return () => {
      void dispose()
    }
  }

  protected resultReceiver(owner: ConsumerRef['owner']): ToolResultReceiver<P, B> | undefined {
    return this.resultReceivers.get(owner)?.receiver
  }
  abstract readonly invoke: ToolRuntime<P, B>['invoke']
  placing?: NonNullable<ToolRuntime<P, B>['placing']>
  forwarded?: NonNullable<ToolRuntime<P, B>['forwarded']>
  abstract readonly inspect: ToolRuntime<P, B>['inspect']
  abstract readonly queries: ToolRuntime<P, B>['queries']
  abstract readonly commands: ToolRuntime<P, B>['commands']
  abstract readonly instances: ToolRuntime<P, B>['instances']
  abstract readonly observation: ToolRuntime<P, B>['observation']
  abstract readonly content: ToolRuntime<P, B>['content']
  abstract readonly body: ToolRuntime<P, B>['body']
  abstract readonly catalog: ToolRuntime<P, B>['catalog']
}
export const toolRuntimeKey = ToolRuntimeService.provide

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolCommandsService<P, B extends ContentBlock>
  extends Service
  implements ToolCommands<P, B>
{
  static readonly provide = 'toolCommands'
  constructor(ctx: Context) {
    super(ctx, ToolCommandsService.provide)
  }
  abstract readonly admit: ToolCommands<P, B>['admit']
  abstract readonly control: ToolCommands<P, B>['control']
  abstract readonly acceptDecision: ToolCommands<P, B>['acceptDecision']
  abstract readonly acceptResource: ToolCommands<P, B>['acceptResource']
  abstract readonly releaseDelivery: ToolCommands<P, B>['releaseDelivery']
  abstract readonly releasePlaceholder: ToolCommands<P, B>['releasePlaceholder']
  abstract readonly scanPending: ToolCommands<P, B>['scanPending']
  abstract readonly loadRecovery: ToolCommands<P, B>['loadRecovery']
  abstract readonly claim: ToolCommands<P, B>['claim']
  abstract readonly planPreparation: ToolCommands<P, B>['planPreparation']
  abstract readonly prepared: ToolCommands<P, B>['prepared']
  abstract readonly enqueue: ToolCommands<P, B>['enqueue']
  abstract readonly prepareStart: ToolCommands<P, B>['prepareStart']
  abstract readonly prepareResume: ToolCommands<P, B>['prepareResume']
  abstract readonly rejectPending: ToolCommands<P, B>['rejectPending']
  abstract readonly recordStart: ToolCommands<P, B>['recordStart']
  abstract readonly preserveProcess: ToolCommands<P, B>['preserveProcess']
  abstract readonly openWait: ToolCommands<P, B>['openWait']
  abstract readonly attachRegistration: ToolCommands<P, B>['attachRegistration']
  abstract readonly attachResource: ToolCommands<P, B>['attachResource']
  abstract readonly planSuspension: ToolCommands<P, B>['planSuspension']
  abstract readonly suspend: ToolCommands<P, B>['suspend']
  abstract readonly preserveResult: ToolCommands<P, B>['preserveResult']
  abstract readonly recordResponse: ToolCommands<P, B>['recordResponse']
  abstract readonly closeWait: ToolCommands<P, B>['closeWait']
  abstract readonly recordControl: ToolCommands<P, B>['recordControl']
  abstract readonly receiveFacts: ToolCommands<P, B>['receiveFacts']
  abstract readonly recordFactAcknowledgement: ToolCommands<P, B>['recordFactAcknowledgement']
  abstract readonly recordScheduling: ToolCommands<P, B>['recordScheduling']
  abstract readonly recordAccount: ToolCommands<P, B>['recordAccount']
  abstract readonly planRelease: ToolCommands<P, B>['planRelease']
  abstract readonly recordRelease: ToolCommands<P, B>['recordRelease']
  abstract readonly recordLateFact: ToolCommands<P, B>['recordLateFact']
  abstract readonly recordLateResult: ToolCommands<P, B>['recordLateResult']
  abstract readonly settleLost: ToolCommands<P, B>['settleLost']
  abstract readonly recordTask: ToolCommands<P, B>['recordTask']
}
export const toolCommandsKey = ToolCommandsService.provide

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolBindingsService<P, B extends ContentBlock, E>
  extends Service
  implements ToolBindings<P, E>, ToolBindingRegistry<P, E, B>
{
  static readonly provide = 'toolBindings'
  constructor(ctx: Context) {
    super(ctx, ToolBindingsService.provide)
  }
  abstract readonly inspect: ToolBindings<P, E>['inspect']
  abstract readonly resolve: ToolBindings<P, E>['resolve']
  abstract readonly recover: ToolBindings<P, E>['recover']
  abstract readonly forget: ToolBindings<P, E>['forget']
  abstract readonly register: ToolBindingRegistry<P, E, B>['register']
  abstract readonly snapshot: ToolBindingRegistry<P, E, B>['snapshot']
  abstract readonly pins: ToolBindingRegistry<P, E, B>['pins']
  abstract readonly close: ToolBindingRegistry<P, E, B>['close']
  abstract readonly reopen: ToolBindingRegistry<P, E, B>['reopen']
  abstract readonly drain: ToolBindingRegistry<P, E, B>['drain']
}
export const toolBindingsKey = ToolBindingsService.provide

export const TOOL_BINDINGS_POINT = 'tool.bindings'

const BINDING_EXAMPLE = [
  'The host binds one, it is not published:',
  '{ point: "tool.bindings", key: "<layer>/<capability>/<version>", item: { key, loaded, digest } }',
].join('\n')

export const toolBindingsContract: Contract = Object.freeze({
  name: TOOL_BINDINGS_POINT,
  title: '工具的绑定',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the binding key: the verified source layer, the capability and the asset version',
  gives: 'the arguments, the environment and the context of one execution',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({ key: 'object', loaded: 'object', digest: 'string' }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one tool bound and ready to be executed',
      fields: Object.freeze({
        key: Object.freeze({
          shape: Object.freeze({ kind: 'json' }),
          says: 'the source layer, the capability and the asset version this binding is for',
        }),
        loaded: Object.freeze({
          shape: Object.freeze({ kind: 'json' }),
          says: 'what was loaded: the author, its declaration and its executor',
        }),
        digest: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          says: 'what this binding was made from; two of the same digest are the same binding',
        }),
      }),
    } as const),
  }),
  trial:
    'It is bound by the host; Tools search lists the tool and Tools execute runs this binding.',
  example: BINDING_EXAMPLE,
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a key with two rows whose executors differ is bound to neither: a call of that tool answers that no author is accessible',
  version: 1,
  revision: 1,
  keys: 'private',
  conformance: null,
  scopes: Object.freeze({
    only: 'deployment',
    why: 'grants-itself',
    note: 'Binding an executor gives a definition its powers; a tenant brings tools on tool.tools and the entry sources.',
  }),
  summary:
    'The executors bound to the definitions of tools. The registry puts each verified row as the one who registers it; its key comes from the verified source, not from the tenant of the one who registers.',
})

declare const verifiedAuthority: unique symbol
export type VerifiedAuthority = ToolAuthority & { readonly [verifiedAuthority]: true }
export type ToolAuthorityFailure =
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'invalid'; reason: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  /** The version is no longer the one its holder holds: the holding as it stands now is the durable evidence. */
  | Readonly<{ kind: 'missing'; evidence: DurableEvidence }>
/** What refuses a contribution outright: a version no longer held is refused at loading, never here. */
export type Refusal = Exclude<ToolAuthorityFailure, { kind: 'missing' }>
export interface ToolContributionAuthority<P> {
  verify(authority: ToolAuthority): Outcome<VerifiedAuthority, ToolAuthorityFailure>
  admits(
    access: Access<P>,
    layer: SourceLayer,
  ): Outcome<void, Exclude<ToolAuthorityFailure, { kind: 'invalid' | 'missing' }>>
}

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolContributionAuthorityService<P>
  extends Service
  implements ToolContributionAuthority<P>
{
  static readonly provide = 'toolContributionAuthority'
  constructor(ctx: Context) {
    super(ctx, ToolContributionAuthorityService.provide)
  }
  abstract readonly verify: ToolContributionAuthority<P>['verify']
  abstract readonly admits: ToolContributionAuthority<P>['admits']
}
export const toolContributionAuthorityKey = ToolContributionAuthorityService.provide

export type ToolResidencyReference = Readonly<{
  holder: string
  tenant: TenantId
  shape: ToolShape
}>
export type ToolResidencyPage = Readonly<{
  items: readonly ToolResidencyReference[]
  next: string | null
}>
export interface ToolResidencyReader {
  referencing(
    input: Readonly<{ scope: 'system'; key: ToolBindingKey; after: string | null }>,
  ): Promise<Outcome<ToolResidencyPage, Readonly<{ kind: 'unavailable'; diagnostic: string }>>>
}

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolResidencyReaderService extends Service implements ToolResidencyReader {
  static readonly provide = 'toolResidencyReader'
  constructor(ctx: Context) {
    super(ctx, ToolResidencyReaderService.provide)
  }
  abstract readonly referencing: ToolResidencyReader['referencing']
}
export const toolResidencyReaderKey = ToolResidencyReaderService.provide

export type ToolLoadFailure =
  | Readonly<{ kind: 'denied' }>
  | Readonly<{ kind: 'invalid'; reason: string }>
  | Readonly<{ kind: 'missing'; evidence: DurableEvidence }>
  | Readonly<{ kind: 'rejected'; evidence: DurableEvidence }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
  | Readonly<{ kind: 'conflict' }>
  | Readonly<{ kind: 'draining' }>
export type ToolLoadState = Readonly<{ key: ToolBindingKey; state: 'loaded' | 'recognized' }>
export type ToolUnloadState = Readonly<{ state: 'retained' | 'draining' | 'released' }>
export type ToolSweepReport = Readonly<{
  reloaded: readonly ToolBindingKey[]
  unloaded: readonly ToolBindingKey[]
}>
export type ToolGenerationsFailure =
  | Readonly<{ kind: 'unknown-key' }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
export interface ToolGenerations<P, E, B extends ContentBlock> {
  ensureLoaded(
    input: Readonly<{ authority: ToolAuthority; access: ToolBindingScope<P> }>,
  ): Promise<Outcome<ToolLoadState, ToolLoadFailure>>
  unload(
    input: Readonly<{ key: ToolBindingKey }>,
  ): Promise<Outcome<ToolUnloadState, ToolGenerationsFailure>>
  sweep(): Promise<
    Outcome<ToolSweepReport, Extract<ToolGenerationsFailure, { kind: 'unavailable' }>>
  >
  loaderFor(authority: ToolAuthority): ToolLoader<P, E, B>
}

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolGenerationsService<P, E, B extends ContentBlock>
  extends Service
  implements ToolGenerations<P, E, B>
{
  static readonly provide = 'toolGenerations'
  constructor(ctx: Context) {
    super(ctx, ToolGenerationsService.provide)
  }
  abstract readonly ensureLoaded: ToolGenerations<P, E, B>['ensureLoaded']
  abstract readonly unload: ToolGenerations<P, E, B>['unload']
  abstract readonly sweep: ToolGenerations<P, E, B>['sweep']
  abstract readonly loaderFor: ToolGenerations<P, E, B>['loaderFor']
}
export const toolGenerationsKey = ToolGenerationsService.provide

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolEnvironmentService<P, E>
  extends Service
  implements ToolEnvironment<P, E>
{
  static readonly provide = 'toolEnvironments'
  constructor(ctx: Context) {
    super(ctx, ToolEnvironmentService.provide)
  }
  abstract readonly adoption: ToolEnvironment<P, E>['adoption']
  abstract readonly prepare: ToolEnvironment<P, E>['prepare']
  abstract readonly inspectPreparation: ToolEnvironment<P, E>['inspectPreparation']
  abstract readonly release: ToolEnvironment<P, E>['release']
  abstract readonly inspectRelease: ToolEnvironment<P, E>['inspectRelease']
}
export const toolEnvironmentsKey = ToolEnvironmentService.provide

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolDecisionBridgeService<P>
  extends Service
  implements ToolDecisionBridge<P>
{
  static readonly provide = 'toolDecisions'
  constructor(ctx: Context) {
    super(ctx, ToolDecisionBridgeService.provide)
  }
  abstract readonly inspectOperation: ToolDecisionBridge<P>['inspectOperation']
  abstract readonly ensure: ToolDecisionBridge<P>['ensure']
  abstract readonly inspect: ToolDecisionBridge<P>['inspect']
  abstract readonly invalidate: ToolDecisionBridge<P>['invalidate']
  abstract readonly resolve: ToolDecisionBridge<P>['resolve']
}
export const toolDecisionsKey = ToolDecisionBridgeService.provide

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolMediaStoreService<P> extends Service implements ToolMediaStore<P> {
  static readonly provide = 'toolMediaStore'
  constructor(ctx: Context) {
    super(ctx, ToolMediaStoreService.provide)
  }
  abstract readonly put: ToolMediaStore<P>['put']
  abstract readonly hold: ToolMediaStore<P>['hold']
  abstract readonly read: ToolMediaStore<P>['read']
}
export const toolMediaStoreKey = ToolMediaStoreService.provide

export type ToolPublication = Extract<
  Awaited<ReturnType<ToolInstanceHost<never>['publish']>>,
  { ok: unknown }
>['ok']
export type ToolRegistrationInput<P> = Readonly<{
  publication: Parameters<ToolInstanceHost<P>['publish']>
  authority: DurableEvidence
}>
export type ToolRegistrationFailure =
  | Readonly<{ kind: 'denied' | 'stale-publication' | 'conflict' }>
  | Readonly<{ kind: 'invalid'; reason: string }>
  | Readonly<{ kind: 'unavailable'; diagnostic: string }>
export type ToolRegistration = Readonly<{
  receipt: ToolPublication
  release(): Promise<Readonly<{ removed: boolean }>>
}>
export interface ToolPublicationAuthority<P> {
  check(input: ToolRegistrationInput<P>): Outcome<void, ToolRegistrationFailure>
}

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolPublicationAuthorityService<P>
  extends Service
  implements ToolPublicationAuthority<P>
{
  static readonly provide = 'toolPublicationAuthority'
  constructor(ctx: Context) {
    super(ctx, ToolPublicationAuthorityService.provide)
  }
  abstract readonly check: ToolPublicationAuthority<P>['check']
}
export const toolPublicationAuthorityKey = ToolPublicationAuthorityService.provide

const directoryNotImplemented =
  'toolInstances register and connect are not implemented until the instance directory increment'
const directoryAdoption = describedAdoption({
  owner: '@omne-harness/tool-cordis-contract',
  name: 'toolInstances',
  revision: '0',
})

/**
 * The instance directory. It is a concrete registry Service (IC-3). Registration and lookup
 * arrive with the instance directory increment. Until then `connect` replies `unsupported` and `register` replies
 * `unavailable`, because `ToolRegistrationFailure` has no `unsupported` variant. Neither
 * method throws or reports success.
 *
 * @owner packages/tool/tool-cordis-contract
 */
export class ToolInstancesService<P> extends Service implements ToolDirectory<P> {
  static readonly provide = 'toolInstances'
  constructor(ctx: Context, _authority: ToolPublicationAuthority<P>) {
    super(ctx, ToolInstancesService.provide)
  }
  readonly connect: ToolDirectory<P>['connect'] = async () =>
    fail({ kind: 'unsupported', adoption: directoryAdoption, reason: directoryNotImplemented })
  async register(
    _input: ToolRegistrationInput<P>,
  ): Promise<Outcome<ToolRegistration, ToolRegistrationFailure>> {
    return fail({ kind: 'unavailable', diagnostic: directoryNotImplemented })
  }
}
export const toolInstancesKey = ToolInstancesService.provide

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolInstanceHostService<P> extends Service implements ToolInstanceHost<P> {
  static readonly provide = 'toolInstanceHost'
  constructor(ctx: Context) {
    super(ctx, ToolInstanceHostService.provide)
  }
  abstract readonly install: ToolInstanceHost<P>['install']
  abstract readonly schedule: ToolInstanceHost<P>['schedule']
  abstract readonly publish: ToolInstanceHost<P>['publish']
  abstract readonly withdraw: ToolInstanceHost<P>['withdraw']
  abstract readonly directory: ToolInstanceHost<P>['directory']
}
export const toolInstanceHostKey = ToolInstanceHostService.provide

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolClockService extends Service implements ToolClock {
  static readonly provide = 'toolClock'
  constructor(ctx: Context) {
    super(ctx, ToolClockService.provide)
  }
  abstract readonly now: ToolClock['now']
  abstract readonly begin: ToolClock['begin']
  abstract readonly elapsed: ToolClock['elapsed']
  abstract readonly waitUntil: ToolClock['waitUntil']
}
export const toolClockKey = ToolClockService.provide

/** @owner packages/tool/tool-cordis-contract */
export abstract class ResultPolicyService<B extends ContentBlock>
  extends Service
  implements ResultPolicy<B>
{
  static readonly provide = 'toolResultPolicy'
  constructor(ctx: Context) {
    super(ctx, ResultPolicyService.provide)
  }
  abstract readonly adoption: ResultPolicy<B>['adoption']
  abstract readonly judge: ResultPolicy<B>['judge']
  abstract readonly judgeResult: ResultPolicy<B>['judgeResult']
}
export const toolResultPolicyKey = ResultPolicyService.provide

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolReadsService<P, B extends ContentBlock>
  extends Service
  implements ToolReads<P, B>
{
  static readonly provide = 'toolReads'
  constructor(ctx: Context) {
    super(ctx, ToolReadsService.provide)
  }
  abstract readonly lookup: ToolReads<P, B>['lookup']
  abstract readonly state: ToolReads<P, B>['state']
  abstract readonly operation: ToolReads<P, B>['operation']
  abstract readonly result: ToolReads<P, B>['result']
  abstract readonly process: ToolReads<P, B>['process']
  abstract readonly wait: ToolReads<P, B>['wait']
  abstract readonly diagnostics: ToolReads<P, B>['diagnostics']
  abstract readonly account: ToolReads<P, B>['account']
  abstract readonly content: ToolReads<P, B>['content']
  abstract readonly body: ToolReads<P, B>['body']
  abstract readonly output: ToolReads<P, B>['output']
}
export const toolReadsKey = ToolReadsService.provide

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolCatalogService<P> extends Service implements ToolCatalog<P> {
  static readonly provide = 'toolCatalog'
  constructor(ctx: Context) {
    super(ctx, ToolCatalogService.provide)
  }
  abstract readonly inspect: ToolCatalog<P>['inspect']
  abstract readonly inspectEach: ToolCatalog<P>['inspectEach']
  abstract readonly usage: ToolCatalog<P>['usage']
  abstract readonly search: ToolCatalog<P>['search']
}
export const toolCatalogKey = ToolCatalogService.provide

const ENTRY_SOURCE_EXAMPLE = [
  '{ "point": "tool.entry-sources", "key": "notes__", "module": "tools.js", "export": "tools" }',
  'tools.js:',
  'export function tools() {',
  '  return {',
  '    tools: {',
  '      pin: {',
  '        summary: "Pins one note.",',
  '        params: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },',
  '        effect: "commit",',
  '        run: async input => ({ pinned: input.text }),',
  '      },',
  '    },',
  '  }',
  '}',
].join('\n')

const entrySourcesContract: Contract = Object.freeze({
  name: TOOL_ENTRY_SOURCES_POINT,
  title: '工具的条目来源',
  tree: 'server',
  arity: 'keyed-one',
  keyFrom: null,
  key: 'the name prefix the source owns, for example mcp__',
  gives:
    'the asking principal and tenant; the entry name when one is selected; the command, arguments, fixed command declaration, call id, whether a program made the call, and abort signal when one is executed',
  item: Object.freeze({
    kind: 'effect',
    fields: Object.freeze({
      prefix: 'string',
      list: 'function',
      select: 'function',
      execute: 'function',
    }),
    shape: Object.freeze({
      kind: 'object',
      says: 'one source of the tool entries an agent can find and call',
      fields: Object.freeze({
        prefix: Object.freeze({
          shape: Object.freeze({ kind: 'text' }),
          optional: true,
          says: 'the name prefix this source owns, for example mcp__; a member of a plugin writes it as its key, and the host builds this from that key',
        }),
        list: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [Object.freeze({ name: 'asking', shape: Object.freeze({ kind: 'json' }) })],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'the entries it has for this asker now',
        }),
        select: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [
              Object.freeze({ name: 'asking', shape: Object.freeze({ kind: 'json' }) }),
              Object.freeze({ name: 'name', shape: Object.freeze({ kind: 'json' }) }),
            ],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'what one entry takes, when an agent picks it',
        }),
        execute: Object.freeze({
          shape: Object.freeze({
            kind: 'function',
            takes: [
              Object.freeze({ name: 'asking', shape: Object.freeze({ kind: 'json' }) }),
              Object.freeze({ name: 'call', shape: Object.freeze({ kind: 'json' }) }),
            ],
            gives: Object.freeze({ kind: 'json' }),
          }),
          says: 'runs one command of one entry and answers what it gave',
        }),
        argumentsChecked: Object.freeze({
          shape: Object.freeze({ kind: 'literal', values: Object.freeze(['true']) }),
          optional: true,
          says: 'true when the host is to hold the arguments of a call to the parameters of its command before execute; the source then gives parameters the host can check whole (from revision 4)',
        }),
      }),
    } as const),
  }),
  trial:
    'Publish it, then in a session Tools search finds its entries under your prefix and Tools execute runs one.',
  resolve: 'conflict',
  binding: 'run',
  onError:
    'a source whose listing throws, times out or names an entry outside its prefix answers unavailable; the other sources and the registry answer as usual',
  version: 1,
  revision: 4,
  keys: 'public',
  conformance: null,
  summary:
    'The sources of tool entries besides the binding registry: each item lists, selects and executes the entries under one name prefix. It is read as the tenant who asks: a source of the deployment is seen by every tenant and is locked, a source a tenant put by that tenant alone.',
  example: ENTRY_SOURCE_EXAMPLE,
})

/** @owner packages/tool/tool-cordis-contract */
export class ToolEntrySourcesService<P, B extends ContentBlock> extends Service {
  static readonly provide = 'toolEntrySources'
  protected readonly tree: DynamisService
  private readonly inflight = new Map<string, Set<symbol>>()
  private readonly idle = new Map<string, (() => void)[]>()
  constructor(ctx: Context) {
    super(ctx, ToolEntrySourcesService.provide)
    const tree = ctx.get(dynamisKey) as DynamisService
    tree.put([declare(entrySourcesContract)])
    this.tree = tree
  }

  /** The sources now in service for the one who asks. A prefix with two sources has none; a point that cannot be read gives none. */
  sources(asker: Scope): readonly ToolEntrySource<P, B>[] {
    const read = list<ToolEntrySource<P, B>>(
      this.tree.registry(),
      TOOL_ENTRY_SOURCES_POINT,
      null,
      asker,
    )
    return read.kind === 'read' ? read.items.map(({ entry }) => entry.item) : []
  }

  /** One call of an entry under this prefix is in flight until the returned function is called. */
  hold(prefix: string): () => void {
    const held = this.inflight.get(prefix) ?? new Set<symbol>()
    this.inflight.set(prefix, held)
    const mark = Symbol('source-call')
    held.add(mark)
    return () => {
      held.delete(mark)
      if (held.size > 0) return
      for (const wake of this.idle.get(prefix) ?? []) wake()
      this.idle.delete(prefix)
    }
  }

  /** A source goes on the point as the one who contributes; it is taken off once its calls in flight have ended. */
  contribute(source: ToolEntrySource<P, B>): void {
    if (!isToolSourcePrefix(source.prefix))
      throw new TypeError(`${JSON.stringify(source.prefix)} is not a tool source prefix`)
    // Read from `this`, not captured: Cordis gives the caller its own view, so the item is put as the caller.
    const { tree } = this
    const drained = (): Promise<void> =>
      (this.inflight.get(source.prefix)?.size ?? 0) === 0
        ? Promise.resolve()
        : new Promise(resolve => {
            this.idle.set(source.prefix, [...(this.idle.get(source.prefix) ?? []), resolve])
          })
    this.ctx.effect(
      () =>
        tree.put(
          by => [
            {
              point: TOOL_ENTRY_SOURCES_POINT,
              key: source.prefix,
              id: '',
              scope: deployment,
              rank: 0,
              digest: `${source.prefix}@${by.fiber}#${by.generation}`,
              item: source,
              lock: true,
            },
          ],
          { drain: drained },
        ),
      'toolEntrySources.contribute',
    )
  }
}
export const toolEntrySourcesKey = ToolEntrySourcesService.provide

export const toolEntrySourcesPlugin: Plugin.Object = {
  name: 'tool-entry-sources',
  inject: [dynamisKey],
  apply(ctx: Context) {
    new ToolEntrySourcesService(ctx)
  },
}

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolReleaseDetailsService<P>
  extends Service
  implements ToolReleaseDetails<P>
{
  static readonly provide = 'toolReleaseDetails'
  constructor(ctx: Context) {
    super(ctx, ToolReleaseDetailsService.provide)
  }
  abstract readonly describe: ToolReleaseDetails<P>['describe']
  readonly target?: NonNullable<ToolReleaseDetails<P>['target']>
}
export const toolReleaseDetailsKey = ToolReleaseDetailsService.provide

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolStartAuthorityService<P>
  extends Service
  implements ToolStartAuthority<P>
{
  static readonly provide = 'toolStartAuthority'
  constructor(ctx: Context) {
    super(ctx, ToolStartAuthorityService.provide)
  }
  abstract readonly exclude: ToolStartAuthority<P>['exclude']
  abstract readonly prepare: ToolStartAuthority<P>['prepare']
  abstract readonly consume: ToolStartAuthority<P>['consume']
  abstract readonly inspect: ToolStartAuthority<P>['inspect']
  abstract readonly invalidate: ToolStartAuthority<P>['invalidate']
}
export const toolStartAuthorityKey = ToolStartAuthorityService.provide

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolStartFenceService<P> extends Service implements ToolStartFence<P> {
  static readonly provide = 'toolStartFence'
  constructor(ctx: Context) {
    super(ctx, ToolStartFenceService.provide)
  }
  abstract readonly invalidate: ToolStartFence<P>['invalidate']
}
export const toolStartFenceKey = ToolStartFenceService.provide

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolResourceResponsesService<P>
  extends Service
  implements ToolResourceResponses<P>
{
  static readonly provide = 'toolResourceResponses'
  constructor(ctx: Context) {
    super(ctx, ToolResourceResponsesService.provide)
  }
  abstract readonly inspectOperation: ToolResourceResponses<P>['inspectOperation']
  abstract readonly ensure: ToolResourceResponses<P>['ensure']
  abstract readonly inspect: ToolResourceResponses<P>['inspect']
  abstract readonly expire: ToolResourceResponses<P>['expire']
  abstract readonly invalidate: ToolResourceResponses<P>['invalidate']
  abstract readonly resolve: ToolResourceResponses<P>['resolve']
}
export const toolResourceResponsesKey = ToolResourceResponsesService.provide

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolChildrenService<P> extends Service implements ToolChildren<P> {
  static readonly provide = 'toolChildren'
  constructor(ctx: Context) {
    super(ctx, ToolChildrenService.provide)
  }
  abstract readonly register: ToolChildren<P>['register']
  abstract readonly exclude: ToolChildren<P>['exclude']
  abstract readonly handOff: ToolChildren<P>['handOff']
  abstract readonly asking: ToolChildren<P>['asking']
  abstract readonly answered: ToolChildren<P>['answered']
  abstract readonly background: ToolChildren<P>['background']
  abstract readonly retain: ToolChildren<P>['retain']
  abstract readonly seal: ToolChildren<P>['seal']
  abstract readonly close: ToolChildren<P>['close']
  abstract readonly stopping: ToolChildren<P>['stopping']
  abstract readonly dispose: ToolChildren<P>['dispose']
  abstract readonly table: ToolChildren<P>['table']
}
export const toolChildrenKey = ToolChildrenService.provide

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolProgramAdmissionService<P>
  extends Service
  implements ProgramActionAdmission<P>
{
  static readonly provide = 'toolProgramAdmission'
  constructor(ctx: Context) {
    super(ctx, ToolProgramAdmissionService.provide)
  }
  abstract readonly admit: ProgramActionAdmission<P>['admit']
}
export const toolProgramAdmissionKey = ToolProgramAdmissionService.provide

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolAccountsService<P> extends Service implements ToolAccounts<P> {
  static readonly provide = 'toolAccounts'
  constructor(ctx: Context) {
    super(ctx, ToolAccountsService.provide)
  }
  abstract readonly list: ToolAccounts<P>['list']
}
export const toolAccountsKey = ToolAccountsService.provide

/** @owner packages/tool/tool-cordis-contract */
export abstract class ToolOffloaderService<P, B extends ContentBlock>
  extends Service
  implements ToolOffloader<P, B>
{
  static readonly provide = 'toolOffloader'
  constructor(ctx: Context) {
    super(ctx, ToolOffloaderService.provide)
  }
  abstract readonly offload: ToolOffloader<P, B>['offload']
}
export const toolOffloaderKey = ToolOffloaderService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    toolResidencyReader: ToolResidencyReaderService
    toolRuntime: ToolRuntimeService<unknown, ContentBlock>
    toolCommands: ToolCommandsService<unknown, ContentBlock>
    toolBindings: ToolBindingsService<unknown, ContentBlock, unknown>
    toolContributionAuthority: ToolContributionAuthorityService<unknown>
    toolGenerations: ToolGenerationsService<unknown, unknown, ContentBlock>
    toolEnvironments: ToolEnvironmentService<unknown, unknown>
    toolDecisions: ToolDecisionBridgeService<unknown>
    toolMediaStore: ToolMediaStoreService<unknown>
    toolInstances: ToolInstancesService<unknown>
    toolPublicationAuthority: ToolPublicationAuthorityService<unknown>
    toolInstanceHost: ToolInstanceHostService<unknown>
    toolClock: ToolClockService
    toolResultPolicy: ResultPolicyService<ContentBlock>
    toolReads: ToolReadsService<unknown, ContentBlock>
    toolCatalog: ToolCatalogService<unknown>
    toolEntrySources: ToolEntrySourcesService<unknown, ContentBlock>
    toolReleaseDetails: ToolReleaseDetailsService<unknown>
    toolStartAuthority: ToolStartAuthorityService<unknown>
    toolStartFence: ToolStartFenceService<unknown>
    toolResourceResponses: ToolResourceResponsesService<unknown>
    toolChildren: ToolChildrenService<unknown>
    toolProgramAdmission: ToolProgramAdmissionService<unknown>
    toolAccounts: ToolAccountsService<unknown>
    toolOffloader: ToolOffloaderService<unknown, ContentBlock>
  }
  interface Events {
    /**
     * A committed change of one Tool call. The payload has identities only. It has no message
     * text, credentials or attachment addresses. The sender catches listener failures and keeps
     * the original commit result. A missed notification is recovered by the authoritative scan.
     *
     * @mode parallel
     * @param tenant - the tenant that owns the call.
     * @param call - the call that changed.
     * @param revision - the call revision after the change.
     */
    'tool-cordis-contract/call-changed'(
      tenant: TenantId,
      call: ToolCallId,
      revision: ToolRevision,
    ): void
    /**
     * A committed change of one binding-registry entry (G7). The payload is the binding key and
     * the kind of change. It has no body, credentials or module path. The sender catches listener
     * failures and keeps the registration result. A missed notification is recovered at the next
     * adoption point by reading `snapshot(scope)` with the tenant's access.
     *
     * @mode parallel
     * @param key - the binding key: source layer, capability identity and asset version.
     * @param change - `registered`, `draining` or `released`.
     */
    'tool-cordis-contract/binding-changed'(
      key: ToolBindingKey,
      change: 'registered' | 'draining' | 'released',
    ): void
  }
}

/** The point of the category: each layer's held definitions are its items. */
export const toolToolsPoint = heldPoint({
  name: 'tool.tools',
  key: 'the tool name',
  summary: 'The tool definitions each layer holds, by name; the names are told to the client.',
  keys: 'public',
})

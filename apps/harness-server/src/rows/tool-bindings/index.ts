import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { TenantId } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import type {
  ToolMessageContentBlock,
  ToolStartAuthority,
} from '@omne-harness/tool-contract/provider'
import {
  ToolStartAuthorityService,
  toolBindingsKey,
  toolCatalogKey,
  toolContributionAuthorityKey,
  toolReleaseDetailsKey,
  toolStartAuthorityKey,
} from '@omne-harness/tool-cordis-contract/cordis'
import {
  createLocalToolBindingsPlugin,
  type LocalToolBindingsPluginInput,
} from '@omne-harness/tool-host-local/cordis'
import { createToolMessageResultCodec } from '@omne-harness/tool'
import { DEFAULT_ENTRY_SOURCE_POLICY } from '@omne-harness/tool-host-local'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  OUTBOUND_GATE_KEY,
  mayLeave,
  outboundGateOf,
  scopeOfTenant,
  type BeforeOutbound,
} from '../../outbound-gate.ts'
import { defineRow } from '../../row.ts'
import { webPortEntry } from './web-port.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { createReleaseAvailability } from './availability.ts'
import { releaseCatalogViewOf } from './catalog-view.ts'
import type { FixedToolRequest } from '@omne-harness/tool-contract'
import { entrySourceScope } from '../../entry/tool-entry-sources.ts'
import { putSessionConditions } from '../../entry/command-conditions-point.ts'
import { officialBindOf, officialLendOf } from '../../entry/official-tools.ts'
import { releaseOf } from '../../entry/tool-release.ts'
import { SEARCH_RANKING } from '../../entry/search-ranking.ts'
import { createReleaseToolsCapability } from './tools-capability.ts'
import { toolBindingsConfig } from './config.ts'
import { createReleaseProgramCalls } from './program-capability.ts'
import { bindReleaseSkills } from './skills.ts'
import { bindReleaseTodoItems } from './todo-items.ts'
import { bindReleaseBackgroundCalls } from './background-calls.ts'
import { attachReleaseWeb, bindReleaseWeb, type WebBindingConfig } from './web.ts'
import { bindReleaseCalendar } from './calendar.ts'
import { attachReleaseScheduleReads, bindReleaseJobs, bindReleaseSchedules } from './schedules.ts'
import { bindReleaseNotifications } from './notifications.ts'
import { bindReleaseAppView } from './app-view.ts'
import { bindReleaseCanvas } from './canvas.ts'
import { bindReleaseSessions } from './sessions.ts'
import { bindReleaseAgents } from './agents.ts'
import { bindReleaseModels } from './models.ts'
import { bindReleaseUsage } from './usage.ts'
import { bindReleaseIsolatedCopies } from './isolated-copies.ts'
import { bindReleaseSwitchWorkspace } from './switch-workspace.ts'
import { attachReleaseWorkspace, bindReleaseWorkspace } from './workspace.ts'
import { bindReleaseLoops } from './loops.ts'
import { AuthorQuestionsService, authorQuestionsKey } from './author-questions.ts'
import { bindReleaseExtensionPoints } from './extension-points.ts'
import { attachReleaseExtensions, bindReleaseExtensions } from './extensions.ts'
import { attachReleaseDrb, bindReleaseDrb } from './drb.ts'
import { companionOf } from '../tool-companions.ts'
import { isReleaseToolRequest, isReleaseToolsRequest } from '../../entry/tool-forward-requests.ts'
import { attachReleaseAsk } from './ask.ts'
import type { ToolBindingKey } from '@omne-harness/tool-contract/provider'
import { attachReleaseTarget, attachScriptHost } from '@omne-harness/tool-definitions'
import { heldScriptHost } from '../tool-host/script-host.ts'

type Input = LocalToolBindingsPluginInput<unknown, unknown, ToolMessageContentBlock>

/** The tools a domain brings: each call of one gets that domain's services attached, read per call. */
const DOMAIN_TOOLS = [
  ['Calendar', bindReleaseCalendar],
  ['Schedules', bindReleaseSchedules],
  ['Jobs', bindReleaseJobs],
  ['Notifications', bindReleaseNotifications],
  ['Canvas', bindReleaseCanvas],
  ['AppView', bindReleaseAppView],
  ['Sessions', bindReleaseSessions],
  ['Agents', bindReleaseAgents],
  ['DynamicWorkflow', bindReleaseAgents],
  ['Models', bindReleaseModels],
  ['Usage', bindReleaseUsage],
  ['SwitchWorkspace', bindReleaseSwitchWorkspace],
  ['Workspace', bindReleaseWorkspace],
  ['IsolatedCopies', bindReleaseIsolatedCopies],
  ['Loops', bindReleaseLoops],
  ['OmneExtensionPoints', bindReleaseExtensionPoints],
  ['OmneExtensions', bindReleaseExtensions],
  ['DRB', bindReleaseDrb],
] as const
type Attachments = Readonly<{
  tools: ReturnType<typeof createReleaseToolsCapability> | null
  web: WebBindingConfig | null
  programs?: ReturnType<typeof createReleaseProgramCalls>
}>

/** The key of the tool a request calls, when a tenant holds that tool; a tool of the release has none here. */
function heldKeyOfRequest(request: FixedToolRequest): ToolBindingKey | undefined {
  const { availability } = request
  if (availability.kind !== 'available' || availability.layer.kind !== 'tenant') return undefined
  const { name, adoption } = availability.definition
  return { layer: availability.layer, asset: { name, adoption } }
}

export function releaseCapability(
  ctx: Context,
  attachments: Attachments,
): NonNullable<Input['capability']> {
  const bound = boundCapability(ctx, attachments)
  return (input, scope) => {
    const key = input.request.releaseTarget
    const done = bound(input, scope)
    const targeted = key === undefined ? done : attachReleaseTarget(done, key)
    const release = releaseOf(ctx)
    const { name } = input.request.availability.definition
    if (isReleaseToolRequest(release, input.request, name)) {
      const attached = companionOf(name)?.attachToCall?.(ctx, input, targeted)
      if (attached !== undefined) return attached
    }
    if (isReleaseToolRequest(release, input.request, 'Ask'))
      return attachReleaseAsk(ctx, input, targeted)
    return targeted
  }
}

function boundCapability(ctx: Context, attachments: Attachments): NonNullable<Input['capability']> {
  return (input, scope) => {
    const release = releaseOf(ctx)
    const { start } = input
    // Tools forwards from the first segment only; resumed segments belong to checkpoint authors.
    const withTools =
      attachments.tools !== null &&
      start.kind === 'start' &&
      isReleaseToolsRequest(release, input.request)
        ? attachments.tools.bind({ ...input, start }, scope)
        : scope
    // A program is run by the first segment of a Code call, and only that call gets the calls.
    if (
      attachments.programs !== undefined &&
      start.kind === 'start' &&
      isReleaseToolRequest(release, input.request, 'Code')
    )
      return attachments.programs.bind({ ...input, start }, withTools)
    // DRB do makes one call of the tool an operation names, as a program does.
    const withPrograms =
      attachments.programs !== undefined &&
      start.kind === 'start' &&
      isReleaseToolRequest(release, input.request, 'DRB')
        ? attachments.programs.bind({ ...input, start }, withTools)
        : withTools
    const withTodos = isReleaseToolRequest(release, input.request, 'TodoItems')
      ? bindReleaseTodoItems(ctx, input, withPrograms)
      : withPrograms
    const withCalls = isReleaseToolRequest(release, input.request, 'BkgToolCalls')
      ? bindReleaseBackgroundCalls(ctx, input, withTodos)
      : withTodos
    const withSkills = isReleaseToolRequest(release, input.request, 'Skills')
      ? bindReleaseSkills(ctx, input, withCalls)
      : withCalls
    const withWeb =
      attachments.web !== null && isReleaseToolRequest(release, input.request, 'Web')
        ? bindReleaseWeb(ctx, input, withSkills, attachments.web)
        : withSkills
    const domain = DOMAIN_TOOLS.find(([name]) => isReleaseToolRequest(release, input.request, name))
    if (domain !== undefined) return domain[1](ctx, input, withWeb)
    const { name } = input.request.availability.definition
    const official = officialBindOf(ctx, name)
    if (official !== undefined && isReleaseToolRequest(release, input.request, name))
      return official(ctx, input, withWeb)
    const held = heldKeyOfRequest(input.request)
    return held === undefined
      ? withWeb
      : attachScriptHost(
          withWeb,
          heldScriptHost(ctx, { principal: input.principal, tenant: input.tenant }, held),
        )
  }
}

const startUnavailable = (diagnostic: string) =>
  fail({ kind: 'unavailable' as const, dependency: toolStartAuthorityKey, diagnostic })

const NOT_ON_DISK = 'what the start rests on is not on disk'

/** The executor enters a start only after this answers `started`: so `started` is answered only once the gate lets the effect leave. */
export function startAuthorityProxy(
  ctx: Context,
  pass: BeforeOutbound = () => Promise.resolve(),
): ToolStartAuthority<unknown> {
  const startedOnDisk = async (
    tenant: TenantId,
    progress: Awaited<ReturnType<ToolStartAuthority<unknown>['inspect']>>,
  ): ReturnType<ToolStartAuthority<unknown>['inspect']> => {
    if ('failure' in progress || progress.ok.kind !== 'started') return progress
    if (await mayLeave(pass, scopeOfTenant(tenant))) return progress
    return succeed({ kind: 'unknown', diagnostic: NOT_ON_DISK })
  }
  const current = (): ToolStartAuthorityService<unknown> | undefined => {
    const service: unknown = ctx.get(toolStartAuthorityKey)
    return service instanceof ToolStartAuthorityService
      ? (service as ToolStartAuthorityService<unknown>)
      : undefined
  }
  const call = async <R>(use: (service: ToolStartAuthorityService<unknown>) => Promise<R>) => {
    const service = current()
    if (service === undefined) return startUnavailable('no start authority provider')
    try {
      return await use(service)
    } catch {
      return startUnavailable('start authority call failed')
    }
  }
  const proxy: ToolStartAuthority<unknown> = {
    exclude: input => call(service => service.exclude(input)),
    prepare: input => call(service => service.prepare(input)),
    consume: input =>
      call(async service => startedOnDisk(input.tenant, await service.consume(input))),
    inspect: input =>
      call(async service => startedOnDisk(input.tenant, await service.inspect(input))),
    invalidate: input => call(service => service.invalidate(input)),
  }
  return Object.freeze(proxy)
}

export function bundleScope(ctx: Context): Input['scope'] {
  return input => {
    const bundle = toolRuntimeHolder(ctx).bundle
    if (bundle === null)
      throw new Error('unavailable: the tool runtime bundle is not built; the author does not run')
    return bundle.value.authorExecution.scope(input)
  }
}

export function bundleSettle(ctx: Context): Input['settle'] {
  return async input => {
    const bundle = toolRuntimeHolder(ctx).bundle
    if (bundle === null)
      return fail({
        kind: 'unavailable',
        dependency: 'toolRuntime',
        diagnostic: 'the tool runtime bundle is not built',
      })
    return bundle.value.authorExecution.settle(input)
  }
}

const bindingsPlugin: Plugin.Object = {
  name: 'tool-bindings',
  inject: [toolContributionAuthorityKey, dynamisKey, OUTBOUND_GATE_KEY],
  Config: toolBindingsConfig,
  apply(ctx: Context, raw: unknown) {
    const config = toolBindingsConfig.parse(raw)
    putSessionConditions(ctx)
    new AuthorQuestionsService(ctx)
    const tools =
      config.tools === undefined ? null : createReleaseToolsCapability(ctx, config.tools)
    const holder = toolRuntimeHolder(ctx)
    if (tools !== null) {
      if (holder.toolsForwarding !== null) throw new Error('Tools capability already installed')
      holder.toolsForwarding = tools
      ctx.effect(
        () => () => {
          void tools.close()
        },
        'tool-bindings.tools-capability',
      )
    }
    const Bindings = createLocalToolBindingsPlugin<unknown, unknown, ToolMessageContentBlock>({
      availability: createReleaseAvailability(ctx),
      view: releaseCatalogViewOf(ctx),
      search: { ...SEARCH_RANKING, maxCachedCorpora: 16 },
      authority: startAuthorityProxy(ctx, outboundGateOf(ctx)),
      scope: bundleScope(ctx),
      settle: bundleSettle(ctx),
      children: () => holder.bundle?.value.children(),
      capability: releaseCapability(ctx, {
        tools,
        web: config.web ?? null,
        programs: createReleaseProgramCalls(ctx),
      }),
      releaseDetails: {
        attach(input) {
          const detached = [
            attachReleaseScheduleReads(ctx, input),
            attachReleaseExtensions(ctx, input),
            attachReleaseDrb(ctx, input),
            attachReleaseWorkspace(ctx, input),
            companionOf(input.name)?.lendToRelease?.(ctx, input) ?? (() => undefined),
            attachReleaseWeb(ctx, input),
            officialLendOf(ctx, input.name)?.(ctx, input) ?? (() => undefined),
          ]
          return () => detached.forEach(detach => detach())
        },
      },
      ...(config.sources === undefined
        ? {}
        : {
            entrySources: {
              scope: entrySourceScope,
              codec: createToolMessageResultCodec(config.sources.resultMaxBytes),
              policy: {
                ...DEFAULT_ENTRY_SOURCE_POLICY,
                listTimeoutMs: config.sources.listTimeoutMs,
              },
            },
          }),
    })
    new Bindings(ctx)
    const { web } = config
    if (web !== undefined)
      ctx.inject([dynamisKey], child => {
        ;(child.get(dynamisKey) as DynamisService).put([
          webPortEntry(web.fetch, outboundGateOf(ctx)),
        ])
      })
  },
}

export const toolBindingsRow = defineRow({
  row: 'tool-bindings',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [toolBindingsKey, toolCatalogKey, toolReleaseDetailsKey, authorQuestionsKey],
    injects: [toolContributionAuthorityKey, dynamisKey, OUTBOUND_GATE_KEY],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: bindingsPlugin,
})

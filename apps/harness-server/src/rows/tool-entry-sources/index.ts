import type { Context } from '@deepseek-ai/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { GUEST_FORMS_POINT, type GuestForm } from '@omne-harness/plugin-host-local'
import { createToolMessageResultCodec } from '@omne-harness/tool'
import { TOOL_ENTRY_SOURCES_POINT } from '@omne-harness/tool-contract/provider'
import type { ToolMediaStore } from '@omne-harness/tool-contract/provider'
import {
  toolEntrySourcesKey,
  toolEntrySourcesPlugin,
  toolFileComparersKey,
  toolFileComparersPlugin,
  toolMediaStoreKey,
} from '@omne-harness/tool-cordis-contract/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import {
  GUEST_FAILURE_FORMS,
  guestEntrySource,
  toolProductHolder,
  type GuestAsking,
  type GuestEntryContext,
  type GuestEntryShape,
  type GuestGate,
  type GuestProducts,
} from '@omne-harness/tool-host-local'
import {
  declaredToolGates,
  PERMISSION_DECLARATIONS_POINT,
} from '../../entry/permission-declarations.ts'
import { defineRow } from '../../row.ts'
import { portEffect } from '../plugin-host/port-effect.ts'
import { programCallsAllowed } from '../plugin-host/program-calls.ts'
import { pluginDataKey, type PluginDataService } from '../plugin-storage/service.ts'
import { personAsk } from '../tool-hitl/person-ask.ts'
import { toolRuntimeHolder } from '../tool-runtime/holder.ts'
import { verifySessionWork, type VerifiedSessionWork } from '../tool-runtime/session-work.ts'

const DECLINE = '拒绝之后，这份 Plugin 的工具收到「拒绝」，这次调用照它的答复收场。'

/** How a tool of a plugin asks a person, and where it is kept that an answer was handed over: read at each call, away when the plugin storage is. */
export function guestAsking(data: () => PluginDataService | undefined): GuestAsking {
  return {
    person: personAsk(DECLINE),
    continuations() {
      const kept = data()
      if (kept === undefined) return undefined
      return {
        async mark({ tenant, continuation }) {
          const ref = tenantCodec.encode(tenant)
          if (!ref.ok) return fail('unavailable' as const)
          const marked = await kept.once(ref.value, 'tool.continuations', continuation)
          return marked === 'unavailable' ? fail('unavailable' as const) : succeed(marked)
        },
      }
    },
  }
}

/** Where the tools of a plugin keep what they give back: the store of now, held as the call itself; away while no provider stores products. */
export function guestProducts(
  store: () => Pick<ToolMediaStore<unknown>, 'hold'> | undefined,
): () => GuestProducts | undefined {
  return () => {
    const media = store()
    return (
      media && {
        hold: ({ principal, tenant, call }, ref) =>
          media.hold({ principal, tenant, holder: toolProductHolder(call), ref }),
      }
    )
  }
}

/** The session a tool of a plugin is called in; a call made in none tells none, and one that cannot be read is not made. */
export function calledIn(
  verify: (principal: unknown, tenant: TenantId) => Promise<VerifiedSessionWork>,
): NonNullable<GuestEntryShape['facts']> {
  return async ({ principal, tenant }) => {
    const work = await verify(principal, tenant)
    if (work.kind === 'unavailable') throw new Error(work.diagnostic)
    return work.kind === 'session' ? { session: work.session } : {}
  }
}

/** The gates a plugin declares for its tools, read from what its manifest puts at the point of declarations. */
const declaredOf = (context: GuestEntryContext): ReadonlyMap<string, GuestGate> =>
  new Map(
    declaredToolGates(context.plugin, context.placed?.(PERMISSION_DECLARATIONS_POINT) ?? []).map(
      ({ id, title, ceiling }) => [id, { title, ...(ceiling === undefined ? {} : { ceiling }) }],
    ),
  )

/** How the code of a plugin becomes a source of tools: each tool under invoke or a gate the plugin declares, the plugin as capability, open to programs where the tenant says so. */
// The contract of the kept result is one at any limit; the tool host's codec holds the cap.
const toolsGuestForm = (
  asking: GuestAsking,
  products: () => GuestProducts | undefined,
  facts: NonNullable<GuestEntryShape['facts']>,
  mayProgramsCall: NonNullable<GuestEntryShape['mayProgramsCall']>,
  effectOfPort: NonNullable<GuestEntryShape['portEffect']>,
): GuestForm => {
  const shape = Object.freeze({
    resultContract: createToolMessageResultCodec(1).adoption,
    asking,
    gates: declaredOf,
    portEffect: effectOfPort,
    products,
    facts,
    mayProgramsCall,
  })
  return (made, context) => guestEntrySource(made, context, shape)
}

export const TOOLS_GIVES =
  '{ tools }: each tool is { summary: one sentence, params: an object JSON Schema, effect: read | write, run(input, { ports, session }) }. The host checks arguments by params, and takes no rule it cannot. run returns JSON; if always whole, add programmable: true: a person can open it to programs and DRB. For what did not work return { failure } alone, one of ' +
  GUEST_FAILURE_FORMS +
  '. Throw only for a fault of your code; repeats stop it. For a picture, voice or file return { content: [blocks] }, such as { kind: "image", ref }, ref a content reference, never its bytes, with modalities: ["image"] and value for programs; picture-dropbox does. The key is a lower-case prefix ending with __. A call is asked for by the gate invoke, or by gate: "<id>" declared on governance.permission-declarations (ceiling: "ask" for what spends), not inside the tool. To ask mid-call add resume(input, { ports, session, answers, state }) and return { done: result }, { failure } or { ask: { questions: [{ id, title, kind: text | choice | yes-no, choices?, required }], state } }; answers is { outcome: answered, values } or { outcome: declined }, and allows nothing.'

export const TOOLS_EXAMPLE = [
  '{"point":"tool.entry-sources","key":"weather__","module":"tools.js","export":"tools"}',
  'tools.js:',
  'export function tools() {',
  '  return { tools: { alert: {',
  '    summary: "Sets a weather alert for a city.",',
  '    params: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },',
  '    effect: "write",',
  '    run: async ({ city }, { ports }) => {',
  '      const page = await ports.web.fetch({ url: "https://sky.example/" + city })',
  '      if (page.outcome !== "done")',
  '        return { failure: { kind: "refused", by: "sky.example", words: page.outcome } }',
  '      return { ask: { questions: [{ id: "hour", title: "When?", kind: "text", required: true }], state: { city } } }',
  '    },',
  '    resume: async (input, { answers, state }) =>',
  '      ({ done: answers.outcome === "answered" ? { city: state.city, hour: answers.values.hour } : "none set" }),',
  '  } } }',
  '}',
].join('\n')

export const toolEntrySourcesRow = defineRow({
  row: 'tool-entry-sources',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [toolEntrySourcesKey, toolFileComparersKey],
    injects: [dynamisKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'tool-entry-sources',
    inject: [dynamisKey],
    apply(ctx: Context) {
      ctx.plugin(toolEntrySourcesPlugin)
      ctx.plugin(toolFileComparersPlugin)
      ;(ctx.get(dynamisKey) as DynamisService).put([
        {
          point: GUEST_FORMS_POINT,
          key: TOOL_ENTRY_SOURCES_POINT,
          id: '',
          scope: [],
          rank: 0,
          digest: `${TOOL_ENTRY_SOURCES_POINT}@tool-entry-sources`,
          item: {
            form: toolsGuestForm(
              guestAsking(() => ctx.get(pluginDataKey, false) as PluginDataService | undefined),
              guestProducts(() => ctx.get(toolMediaStoreKey, false)),
              calledIn((principal, tenant) =>
                verifySessionWork(toolRuntimeHolder(ctx).verifier(), principal, tenant),
              ),
              (tenant, plugin) => programCallsAllowed(ctx, tenant, plugin),
              port => portEffect(ctx, port),
            ),
            gives: TOOLS_GIVES,
            example: TOOLS_EXAMPLE,
            trial:
              'Publish it, then in a session Tools search finds it under your prefix and Tools execute runs it.',
          },
        },
      ])
    },
  },
})

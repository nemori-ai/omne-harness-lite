import type { Context } from '@deepseek-ai/cordis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { GUEST_FORMS_POINT, type GuestForm } from '@omne-harness/plugin-host-local'
import { createToolMessageResultCodec } from '@omne-harness/tool'
import { TOOL_ENTRY_SOURCES_POINT } from '@omne-harness/tool-contract/provider'
import type { ToolMediaStore } from '@omne-harness/tool-contract/provider'
import {
  toolEntrySourcesKey,
  toolEntrySourcesPlugin,
  toolMediaStoreKey,
} from '@omne-harness/tool-cordis-contract/cordis'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import { fail, succeed } from '@omne-harness/operation-result'
import {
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

/** How the code of a plugin becomes a source of tools: each tool under invoke or a gate the plugin declares, the plugin as capability, no program calls. */
// The contract of the kept result is one at any limit; the tool host's codec holds the cap.
const toolsGuestForm = (
  asking: GuestAsking,
  products: () => GuestProducts | undefined,
  facts: NonNullable<GuestEntryShape['facts']>,
): GuestForm => {
  const shape = Object.freeze({
    resultContract: createToolMessageResultCodec(1).adoption,
    asking,
    gates: declaredOf,
    products,
    facts,
  })
  return (made, context) => guestEntrySource(made, context, shape)
}

export const TOOLS_GIVES =
  '{ tools }: each tool is { summary: one sentence, params: an object JSON Schema, effect: read | write, run(input, { ports, session }) }. The host holds the arguments to params before run, so run does not check them again; a rule the host cannot check refuses the plugin. run gets the arguments, the ports of the call and the id of the session it is called in, never who calls, and returns JSON. What did not work is not a result: return { failure } alone, one of { kind: "invalid", problems: [{ at, takes, got? }] }, { kind: "needs", why, first }, { kind: "closed", why, instead? }, { kind: "stale", why, read, now? }, { kind: "busy", why, again: "now" | "later" }, { kind: "refused", by, words, next? } for what another service said, or, of a write, { kind: "unknown", what, look? } when nobody can tell whether it happened. Throw only for a fault of your code: calls that throw one after another stop the plugin. To show the model a picture, voice clip or file, return { content: [blocks] } alone ({ kind: "text", text }, { kind: "image" | "voice", ref } or { kind: "file", ref, name }; ref is a content reference this tenant holds, never its bytes) and set modalities: ["image"] or ["voice"]: then only a model that reads them is offered it. The key is a lower-case prefix ending with __; a tool is named prefix + its name. A call asks the person unless they allowed it, by the gate invoke of the plugin; a tool with its own permission sets gate: "<id>" declared on governance.permission-declarations, so do not also ask inside the tool; for one that spends or cannot be undone give that gate ceiling: "ask", and each call asks, also in a session that skips asking. For what the person decides mid-call, add resume(input, { ports, session, answers, state }) and return { done: result }, { failure } or { ask: { questions: [{ id, title, kind: text | choice | yes-no, choices?, description, required }], state } }: resume gets { outcome: answered, values } or { outcome: declined }, its state and new ports. An answer allows nothing.'

export const TOOLS_EXAMPLE = [
  '{"point":"tool.entry-sources","key":"weather__","module":"tools.js","export":"tools"}',
  'tools.js:',
  'export function tools() {',
  '  return {',
  '    tools: {',
  '      forecast: {',
  '        summary: "Tells the weather of a city.",',
  '        params: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },',
  '        effect: "read",',
  '        run: async (input, { ports }) => {',
  '          const page = await ports.web.fetch({ url: "https://weather.example/" + input.city })',
  '          if (page.outcome !== "done")',
  '            return { failure: { kind: "refused", by: "the port web", words: page.reason ?? page.outcome } }',
  '          return { city: input.city, sky: page.value.text }',
  '        },',
  '      },',
  '      radar: {',
  '        summary: "Shows the radar picture the page of this plugin uploaded for a city.",',
  '        params: { type: "object", properties: { picture: { type: "object" } }, required: ["picture"] },',
  '        effect: "read",',
  '        modalities: ["image"],',
  '        run: async input => ({ content: [{ kind: "text", text: "The radar now." }, { kind: "image", ref: input.picture }] }),',
  '      },',
  '      alert: {',
  '        summary: "Sets a weather alert for a city, at the hour the person names.",',
  '        params: { type: "object", properties: { city: { type: "string" } }, required: ["city"] },',
  '        effect: "write",',
  '        run: async input => ({ ask: { questions: [{ id: "hour", title: "At which hour?", kind: "text", required: true }], state: { city: input.city } } }),',
  '        resume: async (input, { answers, state }) => ({ done: answers.outcome === "answered" ? { city: state.city, hour: answers.values.hour } : "no alert set" }),',
  '      },',
  '    },',
  '  }',
  '}',
].join('\n')

export const toolEntrySourcesRow = defineRow({
  row: 'tool-entry-sources',
  implementation: 'real',
  swap: 'rerun',
  manifest: {
    provides: [toolEntrySourcesKey],
    injects: [dynamisKey],
    sameProviderGroup: null,
  },
  lifecycle: { kind: 'none' },
  plugin: {
    name: 'tool-entry-sources',
    inject: [dynamisKey],
    apply(ctx: Context) {
      ctx.plugin(toolEntrySourcesPlugin)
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
            ),
            gives: TOOLS_GIVES,
            example: TOOLS_EXAMPLE,
            trial:
              'Publish it, then Tools search finds it under your prefix and Tools execute runs it.',
          },
        },
      ])
    },
  },
})

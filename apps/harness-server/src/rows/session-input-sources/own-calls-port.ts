import type { Context } from '@deepseek-ai/cordis'
import { scopeOfLayer } from '@omne-harness/assets'
import { list } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { PORTS_POINT, type PortCaller, type PortItem } from '@omne-harness/plugin-host-local'
import { pluginOfFiber, type PortAnswer, type PortFactory } from '@omne-harness/plugin-protocol'
import { TOOL_ENTRY_SOURCES_POINT } from '@omne-harness/tool-contract/provider'
import { away, calledIn, readBack, wordsOf, type Asked, type Block } from './session-reading.ts'

export const OWN_CALLS_PORT = 'own-calls'
const OWN_CALLS = 10
const MOST_OWN_CALLS = 20

type OwnCall = Asked &
  Readonly<{ call: string; outcome: string | null; texts: readonly string[] | null }>

/** Keeps the calls of the tools `isOwn` knows, read from the newest entry back; a result says how it ended only where it was not completed, and an id may come again in an older turn. */
export function ownCallsReader(isOwn: (tool: string) => boolean, most: number) {
  const calls: OwnCall[] = []
  const answers: Pick<OwnCall, 'call' | 'outcome' | 'texts'>[] = []
  return {
    calls: calls as readonly OwnCall[],
    /** True once as many are kept as were asked for. */
    take(kind: string, blocks: readonly Block[]): boolean {
      if (kind === 'message.tool') {
        const mark = blocks.find(block => block.kind === 'tool_result')
        if (typeof mark?.callId === 'string')
          answers.push({
            call: mark.callId,
            outcome: typeof mark.outcome === 'string' ? mark.outcome : 'completed',
            texts: wordsOf(blocks),
          })
      }
      if (kind !== 'message.assistant') return false
      for (const { kind: block, callId, name, arguments: args } of blocks.toReversed()) {
        if (block !== 'tool_call' || typeof callId !== 'string' || typeof name !== 'string')
          continue
        const at = answers.findIndex(({ call }) => call === callId)
        const [answer = { outcome: null, texts: null }] = at < 0 ? [] : answers.splice(at, 1)
        const asked = calledIn(name, args)
        if (isOwn(asked.tool) && calls.length < most)
          calls.push({ ...answer, call: callId, ...asked })
      }
      return calls.length >= most
    },
  }
}

/** The prefixes under which a plugin holds tools now, for one tenant: a prefix two plugins hold differently is neither's. */
function prefixesOf(ctx: Context, { tenant, plugin }: PortCaller): readonly string[] | undefined {
  const registry = (ctx.get(dynamisKey, false) as DynamisService | undefined)?.registry()
  const held =
    registry && list(registry, TOOL_ENTRY_SOURCES_POINT, null, scopeOfLayer('tenant', tenant))
  if (held?.kind !== 'read') return undefined
  return held.items.flatMap(({ entry }) =>
    pluginOfFiber(entry.instance.fiber) === plugin ? [entry.key] : [],
  )
}

/** The calls of the tools the plugin itself holds, in the session the caller works in. */
export function ownCallsPort(ctx: Context): PortFactory<PortCaller> {
  return caller => ({
    async recent(input): Promise<PortAnswer> {
      const { most = OWN_CALLS } = input as { most?: number }
      if (most < 1 || most > MOST_OWN_CALLS)
        return { outcome: 'refused', reason: `invalid: most is 1 to ${String(MOST_OWN_CALLS)}` }
      const prefixes = prefixesOf(ctx, caller)
      if (prefixes === undefined) return away('the registry is not there now')
      const reading = ownCallsReader(tool => prefixes.some(prefix => tool.startsWith(prefix)), most)
      const stopped = await readBack(ctx, caller, ({ kind, blocks }) => reading.take(kind, blocks))
      return stopped ?? { outcome: 'done', value: { calls: reading.calls } }
    },
  })
}

export const ownCallsPortEntry = (ctx: Context) => ({
  point: PORTS_POINT,
  key: OWN_CALLS_PORT,
  id: '',
  scope: [],
  rank: 0,
  digest: `${OWN_CALLS_PORT}@session-input-sources`,
  item: {
    make: ownCallsPort(ctx),
    effect: 'read',
    methods: {
      recent: {
        takes: {
          kind: 'object',
          fields: {
            most: {
              shape: { kind: 'integer' },
              optional: true,
              says: `at most this many; ${String(OWN_CALLS)}, and at most ${String(MOST_OWN_CALLS)}`,
            },
          },
        },
        says: 'the calls of the tools of your plugin in the session the caller works in, newest first; no other call and nothing the person said',
        answers:
          'done with { calls: [{ call, tool, arguments, outcome, texts }] }: tool and arguments as the tool was called, also through Tools; outcome is completed, failed or stopped, and texts what it gave the model, both null for a call that has given nothing yet, such as the one that asks; calls far back are left out; refused with not-in-a-session or invalid; unavailable',
      },
    },
    example: '{"port": "own-calls", "method": "recent", "input": {"most": 5}}',
  } satisfies PortItem,
})

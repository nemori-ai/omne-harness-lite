// @module-tag slow
// A tool an official Plugin brings, taken out and put back while the release runs: its binding goes with the Plugin, and sessions that have it at hand go on.
import type { Context, Fiber } from '@deepseek-ai/cordis'
import { expect, it } from 'vitest'
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { defineRow } from '../../../src/row.ts'
import { settledSession } from '../../governance/tenant-settings-support.ts'
import { savedTenant } from '../../r9/support.ts'
import { heldForAll } from '../../support/official-plugins.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCalls,
  toolCallsByRequest,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const TOOL = 'Goal'
const ASK = 'read the goal'

/** An official Plugin of one tool and nothing else, which this test takes out and puts back. */
function bringer() {
  const plugin = {
    name: 'test-bringer',
    inject: ['officialTools'],
    apply: (ctx: Context) => ctx.officialTools.bring(TOOL, (_ctx, _call, scope) => scope as never),
  }
  let at: Context | undefined
  let up: Fiber | undefined
  const definition = defineRow({
    row: 'test-bringer',
    implementation: 'contract-double',
    manifest: { provides: [], injects: ['officialTools'], sameProviderGroup: null },
    lifecycle: { kind: 'none' },
    plugin: {
      name: 'test-bringer-row',
      inject: ['officialTools'],
      apply(ctx: Context) {
        at = ctx
        up = ctx.plugin(plugin)
      },
    },
  })
  return {
    row: { id: 'test-bringer', plugin: 'test-bringer', config: {}, definition },
    out: () => up?.dispose(),
    async back() {
      up = at?.plugin(plugin)
      await up
    },
  }
}

/** Calls the tool once for each message that asks for it, and keeps every request. */
function calling() {
  const requests: Asked[] = []
  const script = toolCallsByRequest(asked => {
    requests.push(asked)
    const since = asked.said.slice(asked.said.findLastIndex(each => each.from === 'person'))
    const wanted = since[0]?.text.includes(ASK) && since.every(each => each.calls.length === 0)
    const call = { tool: TOOL, arguments: JSON.stringify({ command: 'help', params: {} }) }
    return wanted ? [{ id: `call-${String(requests.length)}`, ...call }] : []
  })
  return { requests, script }
}

const bindingsOf = (tree: ReleaseTree) =>
  heldForAll(tree).filter(each => each.startsWith('tool.bindings/') && each.includes(TOOL))

it(
  'taken out, the tool leaves no binding and what stands in for it answers; put back, there is one binding and the tool itself answers again, named and described as before',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const { requests, script } = calling()
    const { row, out, back } = bringer()
    const exit = await onReleaseTree(
      {
        script,
        withoutRows: () => ['goal'],
        addedRows: [row],
        permission: 'bypass-permissions',
      },
      async tree => {
        const taken = () => toolCalls(tree.storageRoot).filter(({ tool }) => tool === TOOL).length
        const of = async (kind: string) =>
          (await historyOf(tree, session)).filter(entry => entry.kind === kind)
        const loaded = () =>
          pollUntil(
            'the tool to be loaded',
            async () => bindingsOf(tree).length,
            count => count > 0,
          )
        /** One turn that calls the tool: how the tool was told to the model, and what the call was answered. */
        async function turn() {
          const [from, runs] = [requests.length, (await of('run.terminal')).length]
          const at = ['--session', session, '--tenant', savedTenant(tree.home)]
          const sent = await tree.cli(['send-input', ...at, '--text', ASK])
          expect(sent.status, sent.stderr + sent.stdout).toBe(0)
          const ended = await pollUntil(
            'the run to end',
            () => of('run.terminal'),
            found => found.length > runs,
          )
          expect(JSON.stringify(ended.at(-1)?.payload)).toContain('completed')
          const told = requests[from]?.tools.find(({ name }) => name === TOOL)
          return { told, answer: JSON.stringify((await of('message.tool')).at(-1)?.payload) }
        }

        await loaded()
        const session = await settledSession(tree, 'hello')
        const real = await turn()
        expect(real.told).toBeDefined()
        expect([bindingsOf(tree).length, taken()]).toEqual([1, 1])

        await out()
        expect(bindingsOf(tree)).toEqual([])
        const stood = await turn()
        expect(stood.told).toEqual(real.told)
        expect(stood.answer).toMatch(/not (?:here|available)|unavailable/u)
        expect([bindingsOf(tree).length, taken()]).toEqual([0, 1])

        await back()
        await loaded()
        const again = await turn()
        expect(again.told).toEqual(real.told)
        expect([bindingsOf(tree).length, taken()]).toEqual([1, 2])
      },
    )
    expect(exit).toBe(0)
  },
)

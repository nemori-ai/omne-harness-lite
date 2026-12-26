import { expect } from 'vitest'
import { Asked, type AskedCall, type Said } from '../../src/lab/model-gateway/asked.ts'
import type { GatewayScript } from '../fixtures/model-gateway.ts'
import {
  history,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
  type ScriptedToolCall,
} from './release-tree.ts'
import { nextCallOf } from './tools-flow.ts'

/** One call the scripted model makes: the tool and the whole arguments object it sends. */
export type PlannedCall = Readonly<{ tool: string; arguments: Record<string, unknown> }>

/** A call of one command of a tool; a command that may run in the background needs an intent. */
export const command = (
  tool: string,
  name: string,
  params: Record<string, unknown>,
  intent?: string,
): PlannedCall => ({
  tool,
  arguments: { command: name, ...(intent === undefined ? {} : { intent }), params },
})

type Commands = (name: string, params: Record<string, unknown>) => PlannedCall
const commandsOf =
  (tool: string, intent?: string): Commands =>
  (name, params) =>
    command(tool, name, params, intent)

export const files = commandsOf('Files', 'test call')
export const extensions = commandsOf('OmneExtensions')
export const extensionPoints = commandsOf('OmneExtensionPoints')
export const skills = commandsOf('Skills')
export const tools = commandsOf('Tools')
export const drbCall = commandsOf('DRB', 'test call')
export const loops = (name: string, params: Record<string, unknown> = {}): PlannedCall =>
  command('Loops', name, params)
/** A dispatch starts in the background, so it carries the intent its command requires. */
export const agents: Commands = (name, params) =>
  command('Agents', name, params, name === 'dispatch' ? 'hand the work over' : undefined)
/** A call of a tool by its own arguments, as the model sends them. */
export const direct = (tool: string, args: Record<string, unknown>): PlannedCall => ({
  tool,
  arguments: args,
})

/** A user message that tells the scripted model which calls to make in each of its next steps. */
export const plan = (...steps: readonly (readonly PlannedCall[])[]): string =>
  `PLAN ${JSON.stringify(steps)} END`

const PLAN = /PLAN (.*) END/su

/** In a planned call, stands for what the latest tool result said to read next: a call still running is followed by it. */
const NEXT = '$next'
const NOTHING_TO_READ = { kind: 'invocation', reference: 'nothing-was-pending', after: null }

/** Reads on as Tools told: the params of the `next` it gave last. A result that is already there gives nothing to follow. */
export const follow: PlannedCall = Object.freeze({
  tool: 'Tools',
  arguments: { command: 'read_result', params: NEXT },
})

function nextParams(asked: Asked): string {
  const told = asked
    .by('tool')
    .flatMap(result => result.text.split('\n'))
    .flatMap(line => {
      try {
        const next = (JSON.parse(line) as { next?: { params?: unknown } }).next
        return next?.params === undefined ? [] : [next.params]
      } catch {
        return []
      }
    })
    .at(-1)
  return JSON.stringify(told ?? NOTHING_TO_READ)
}

/** The model makes the calls of the step it is at: one step for each of its earlier turns with calls. */
export function plannedStep(asked: Asked): readonly ScriptedToolCall[] {
  const at = asked.said.findLastIndex(
    said => (said.from === 'person' || said.from === 'work') && PLAN.test(said.text),
  )
  const found = at < 0 ? undefined : PLAN.exec(asked.said[at]!.text)?.[1]
  if (found === undefined) return []
  const steps = JSON.parse(found) as readonly (readonly PlannedCall[])[]
  const done = asked.said
    .slice(at + 1)
    .filter(said => said.from === 'assistant' && said.calls.length > 0).length
  const next = nextParams(asked)
  return (steps[done] ?? []).map((call, index) => ({
    id: `call_${String(at)}_${String(done)}_${String(index)}`,
    tool: call.tool,
    arguments: JSON.stringify(call.arguments).replaceAll(`"${NEXT}"`, next),
  }))
}
export const plannedModel = toolCallsByRequest(plannedStep)

const recovers = (call: AskedCall): boolean => call.arguments.includes('"read_result"')
const recoveryTurn = (said: Said): boolean => said.calls.length > 0 && said.calls.every(recovers)

/**
 * The planned model, which also does what Tools asks of a forward still pending: it reads the result with the
 * recovery call before the next step, and those reads are not steps of the plan.
 */
export const plannedFollowing: GatewayScript = request => {
  const { asked } = request
  const last = asked.last
  const next = last?.from === 'tool' ? nextCallOf(last.text) : undefined
  if (next !== undefined) {
    const id = `recover_${String(asked.said.length)}`
    return toolCallsByRequest(() => [{ id, tool: 'Tools', arguments: JSON.stringify(next) }])(
      request,
    )
  }
  const reads = new Set(asked.said.filter(recoveryTurn).flatMap(said => said.calls.map(c => c.id)))
  const said = asked.said.filter(
    each => !recoveryTurn(each) && !(each.answers !== undefined && reads.has(each.answers)),
  )
  return plannedModel({ ...request, asked: new Asked({ ...asked, said }) })
}

/** Whoever acts on the tree: its first account, or another with a home of its own. */
export type Acting = Pick<ReleaseTree, 'cli' | 'port' | 'home'>

export async function cliOk(tree: Pick<Acting, 'cli'>, args: readonly string[]) {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as { outcome: string; body: Record<string, unknown> }
}

/** Sends plans to sessions one run at a time; each answer is the text of the tool results of that run. */
export function planner(tree: Acting) {
  const progress = new Map<string, { runs: number; results: number }>()
  return async (
    session: string,
    ...steps: readonly (readonly PlannedCall[])[]
  ): Promise<string> => {
    const at = progress.get(session) ?? { runs: 0, results: 0 }
    progress.set(session, at)
    at.runs += 1
    await cliOk(tree, ['send-input', '--session', session, '--text', plan(...steps)])
    const wanted = at.runs
    const entries = await pollUntil(
      `run ${String(wanted)} to end`,
      () => history(tree.port, tree.home, session),
      seen => seen.filter(entry => entry.kind === 'run.terminal').length >= wanted,
    )
    const results = toolResults(entries)
    const fresh = results.slice(at.results)
    at.results = results.length
    return fresh.join('\n')
  }
}

// @module-tag slow
// An archive that lands between the acceptance of a call and its start: the call never starts, it ends, and the server
// stops with nothing left. The step is held where the ledger says the phase, so no case waits for a moment to come.
import { expect, it } from 'vitest'
import { executionEnvironmentKey } from '@omne-harness/execution-environment-cordis-contract/cordis'
import { toolStartAuthorityKey } from '@omne-harness/tool-cordis-contract/cordis'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolLedger,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const run = (id: string, behind = false) => ({
  id,
  tool: 'Shell',
  arguments: JSON.stringify({
    command: 'execute',
    intent: 'keep busy',
    params: { script: 'sleep 90', ...(behind ? { run_in_background: true } : {}) },
  }),
})
const BUSY = run('call-busy')
/** Makes each call once, one reply after the other. */
const optionsFor = (...calls: readonly (typeof BUSY)[]) => ({
  script: toolCallsByRequest(asked =>
    asked.mentions('busy') ? calls.filter(call => !asked.mentions(call.id)).slice(0, 1) : [],
  ),
  permission: 'bypass-permissions',
})

type Step = (...input: unknown[]) => Promise<unknown>
const shells = (tree: ReleaseTree) =>
  toolLedger(tree.storageRoot).filter(row => row.tool === 'Shell')
const shell = (tree: ReleaseTree) => shells(tree)[0]
const isOver = (row: ReturnType<typeof shell>): boolean =>
  row?.phase === 'settled' && row.released && row.tasks.length === 0

/** Holds the first call of a step made while the Shell call is in the ledger. */
function holdStep(tree: ReleaseTree, key: string, method: string) {
  const service = tree.scope.get(key) as Record<string, Step> | undefined
  const step = service?.[method]?.bind(service)
  if (service === undefined || step === undefined) throw new Error(`no ${key}.${method}`)
  const reached = Promise.withResolvers<string | undefined>()
  const released = Promise.withResolvers<void>()
  let isHeld = false
  Object.assign(service, {
    [method]: async (...input: unknown[]) => {
      const phase = isHeld ? undefined : shell(tree)?.phase
      if (phase !== undefined) {
        isHeld = true
        reached.resolve(phase)
        await released.promise
      }
      return step(...input)
    },
  })
  return { reached: reached.promise, go: () => released.resolve() }
}

it.each([
  ['preparing', executionEnvironmentKey, 'resolvePlacement'],
  ['starting', toolStartAuthorityKey, 'consume'],
] as const)(
  'a call archived while it is %s ends interrupted, and nothing of it runs',
  { timeout: 180_000 },
  async (phase, key, method) => {
    const exitCode = await onReleaseTree(optionsFor(BUSY), async tree => {
      const step = holdStep(tree, key, method)
      const session = await tree.startSession('busy')
      expect(await step.reached).toBe(phase)
      expect(await tree.archive(session)).toHaveProperty('ok')
      await pollUntil(
        'the call to be asked to end',
        () => shell(tree),
        row => row?.phase === 'settled' || row?.tasks.includes('stop') === true,
      )
      step.go()
      const ended = await pollUntil('the call to end', () => shell(tree), isOver)
      expect(ended).toMatchObject({ terminal: 'interrupted' })
    })
    expect(exitCode).toBe(0)
  },
)

it(
  'a call archived while it waits for a place in the queue is never taken, and nothing is left of it',
  { timeout: 180_000 },
  async () => {
    const two = { ...optionsFor(run('call-first', true), BUSY), queueCapacity: 1 }
    const exitCode = await onReleaseTree(two, async tree => {
      const waits = Promise.withResolvers<void>()
      const runtime = tree.toolRuntime()
      const invoke = runtime.invoke.bind(runtime)
      Object.assign(runtime, {
        invoke: async (input: Parameters<typeof invoke>[0]) => {
          const outcome = await invoke(input)
          if (outcome.kind === 'rejected' && outcome.failure.kind === 'unavailable') waits.resolve()
          return outcome
        },
      })
      const session = await tree.startSession('busy')
      await waits.promise
      expect(await tree.archive(session)).toHaveProperty('ok')
      await pollUntil(
        'the call that held the place to end',
        () => shell(tree),
        row => row?.phase === 'settled' && row.released,
      )
      await pollUntil(
        'the run to end',
        async () => toolResults(await historyOf(tree, session)),
        results => results.length === 2,
      )
      expect(shells(tree)).toHaveLength(1)
    })
    expect(exitCode).toBe(0)
  },
)

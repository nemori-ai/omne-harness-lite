import { Context, type Plugin } from '@deepseek-ai/cordis'
import { afterEach, describe, expect, test, vi } from 'vitest'
import { executionEnvironmentKey } from '@omne-harness/execution-environment-cordis-contract/cordis'
import { executionSandboxRow } from '../../../src/rows/execution-sandbox/index.ts'
import { sandboxStandingOf } from '../../../src/rows/execution-sandbox/standing.ts'

const STEPS = ['making the backend', 'the check', 'reading the proxy of the computer'] as const
type Step = (typeof STEPS)[number]

/** Each step waits at `at` until it is called off; `endsWell`: it then answers all the same. */
const world = vi.hoisted(() => ({
  at: '' as string,
  endsWell: false,
  reached: () => {},
  done: [] as string[],
  async step<T>(name: string, signal: AbortSignal, answer: T): Promise<T> {
    if (world.at !== name) return answer
    world.reached()
    await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }))
    if (!world.endsWell) throw signal.reason
    return answer
  },
}))

vi.mock('@omne-harness/execution-environment-sandbox', async actual => ({
  ...(await actual<object>()),
  async createSeatbeltBackend({ signal }: { signal: AbortSignal }) {
    const backend = {
      prove: (calledOff: AbortSignal) => world.step('the check', calledOff, { kind: 'holds' }),
      close: async () => void world.done.push('backend closed'),
    }
    return world.step('making the backend', signal, backend)
  },
  createSandboxProvider: () => ({ retire: async () => void world.done.push('provider retired') }),
}))
vi.mock('../../../src/rows/execution-sandbox/host-proxy.ts', () => ({
  hostProxy: (_env: unknown, _platform: unknown, signal: AbortSignal) =>
    world.step('reading the proxy of the computer', signal, undefined),
}))
vi.mock('@omne-harness/egress-proxy', async actual => ({
  ...(await actual<object>()),
  createEgressProxy: () => {
    world.done.push('proxy made')
    return { close: async () => void world.done.push('proxy closed') }
  },
}))

const CONFIG = {
  own: { roots: [], shown: [], worked: [] },
  stateDirectory: '/s',
  cacheDirectory: '/c',
  connectionsDirectory: '/n',
}

async function stoppedAt(at: Step | 'nothing', endsWell = false) {
  const reached = Promise.withResolvers<void>()
  Object.assign(world, { at, endsWell, reached: reached.resolve, done: [] })
  const root = new Context()
  const warned: string[] = []
  root.logger.exporter({
    levels: { default: 2 },
    export: ({ type, args }) => void (type === 'warn' && warned.push(args.map(String).join(' '))),
  })
  root.provide(executionEnvironmentKey, {
    registerProvider: () => {
      world.done.push('registered')
      return async () => void world.done.push('withdrawn')
    },
  })
  const row = root.plugin(executionSandboxRow as Plugin.Object, CONFIG)
  await row
  const standing = sandboxStandingOf(row.ctx)
  if (at === 'nothing') await standing
  else await reached.promise
  await row.dispose()
  const found = await standing
  await root.fiber.dispose()
  return { found, warned, done: world.done }
}

describe(
  'a server that stops while the sandbox is set up',
  { skip: process.platform !== 'darwin' },
  () => {
    afterEach(() => void vi.clearAllMocks())

    const CLOSED: Readonly<Record<Step, readonly string[]>> = {
      'making the backend': [],
      'the check': ['backend closed'],
      'reading the proxy of the computer': ['backend closed'],
    }

    test.each(STEPS)(
      'calls off %s, takes down what was made and says nothing of a sandbox',
      async at => {
        const { found, warned, done } = await stoppedAt(at)
        expect(found).toEqual({ kind: 'none', why: 'called-off' })
        expect(warned).toEqual([])
        expect(done).toEqual(CLOSED[at])
      },
    )

    test.each(STEPS)('registers nothing where %s ends well all the same', async at => {
      const { found, warned, done } = await stoppedAt(at, true)
      expect(found).toEqual({ kind: 'none', why: 'called-off' })
      expect(warned).toEqual([])
      expect(done).toEqual(['backend closed'])
    })

    test('takes all of it down in the other order once it stands', async () => {
      const { found, done } = await stoppedAt('nothing')
      expect(found).toEqual({ kind: 'holds' })
      expect(done).toEqual([
        'proxy made',
        'registered',
        'withdrawn',
        'provider retired',
        'proxy closed',
        'backend closed',
      ])
    })
  },
)

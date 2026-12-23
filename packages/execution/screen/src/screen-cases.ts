import {
  monitorsProblem,
  type Monitor,
  type ScreenBackend,
  type ScreenPermission,
  type Shot,
} from './backend.ts'

/** Two screens of different scale; a stand-in of a backend answers from it. */
export type ScreenScene = Readonly<{ screens: readonly Monitor[]; permission: ScreenPermission }>

export type ScreenContractCase = Readonly<{
  name: string
  /** Runs the case against a backend over the scene; rejects with what did not hold. */
  run(open: (scene: ScreenScene) => ScreenBackend | Promise<ScreenBackend>): Promise<void>
}>

const SCREENS: readonly Monitor[] = [
  {
    id: '1',
    name: 'Built-in',
    primary: true,
    pixels: { width: 3024, height: 1964 },
    scale: 2,
    origin: { x: 0, y: 0 },
  },
  {
    id: '3',
    name: 'External',
    primary: false,
    pixels: { width: 1920, height: 1080 },
    scale: 1,
    origin: { x: -1920, y: 0 },
  },
]
const SCENE: ScreenScene = { screens: SCREENS, permission: 'satisfied' }

function same(actual: unknown, expected: unknown, what: string): void {
  const left = JSON.stringify(actual)
  const right = JSON.stringify(expected)
  if (left !== right) throw new Error(`${what}: expected ${right}, got ${left}`)
}
const sized = (shot: Shot | 'not-found') =>
  shot === 'not-found' ? shot : [shot.width, shot.height]

/** What a caller may count on whichever backend pictures the screens. */
export const screenContractCases: readonly ScreenContractCase[] = [
  {
    name: 'lists every screen once, with one primary and a geometry that holds together',
    async run(open) {
      const listed = await (await open(SCENE)).list()
      same(listed, SCREENS, 'the listing')
      same(monitorsProblem(listed), null, 'the geometry')
    },
  },
  {
    name: 'takes a frame of each screen in exactly its physical pixels',
    async run(open) {
      const backend = await open(SCENE)
      for (const { id, pixels } of SCREENS)
        same(
          sized(await backend.capture({ screen: id, region: null })),
          [pixels.width, pixels.height],
          `the frame of screen ${id}`,
        )
    },
  },
  {
    name: 'takes exactly the region that is asked for',
    async run(open) {
      const region = { x: 3, y: 4, width: 10, height: 20 }
      const shot = await (await open(SCENE)).capture({ screen: '3', region })
      same(sized(shot), [10, 20], 'the region')
    },
  },
  {
    name: 'answers not-found for a screen it does not list, never another screen',
    async run(open) {
      const shot = await (await open(SCENE)).capture({ screen: '2', region: null })
      same(shot, 'not-found', 'the frame of a stranger')
    },
  },
  {
    name: 'tells whether the system lets it read the screens',
    async run(open) {
      for (const permission of ['satisfied', 'unsatisfied'] as const)
        same(await (await open({ ...SCENE, permission })).permission(), permission, 'the answer')
    },
  },
]

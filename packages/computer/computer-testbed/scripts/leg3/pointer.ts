// Topics 1 and 3: how far a slider is dragged, and what each way of the pointer comes to under the person's window.
import { informed, near } from '../../src/rows.ts'
import type { Cell, Topic } from './run.ts'
import type { Cover, Host, Scene, Setting, Step } from './scenes.ts'
import { cellOf, click, rest, turn } from './ways.ts'

const TARGETS = [0.3, 0.7, 0.5, 0.9]
const HOSTS: readonly Host[] = ['native', 'web']
const drag = (scene: Scene, to: number): readonly Step[] => [
  turn,
  { act: 'drag', spot: scene.knob(0.05), to: scene.knob(to) },
  rest,
]
const targetAt = (at: number) => TARGETS[at % TARGETS.length]!

export const slider: Topic = {
  about: 'where a slider stands after it was dragged',
  each: 20,
  cells: HOSTS.flatMap(host => {
    const setting: Setting = { host }
    const got = (held: Readonly<Record<string, unknown>>) => held['slider']
    return [
      cellOf({
        name: `${host}: drag`,
        setting,
        try: (scene, at) => ({ steps: drag(scene, targetAt(at)) }),
        want: targetAt,
        got,
        right: near(0.05),
      }),
      cellOf({
        name: `${host}: press on the knob and let go`,
        setting,
        try: scene => ({ steps: [turn, click(scene.knob(0.05)), rest] }),
        want: 0.05,
        got,
        right: near(0.02),
        stays: true,
      }),
    ]
  }),
}

const SHARE: Readonly<Record<Cover, readonly [number, number]>> = {
  none: [0, 0],
  half: [0.4, 0.6],
  full: [0.99, 1],
}
/** A try only counts when the window of the person lay over the other one as it was meant to. */
const lying = (cover: Cover, cell: Cell): Cell => ({
  ...cell,
  run: async (run, scene, count) => {
    const [least, most] = SHARE[cover]
    const rows = await cell.run(run, scene, count)
    return rows.map(row => {
      const covered = Number(row['covered'])
      const lies = covered >= least && covered <= most
      return lies ? row : { ...row, void: `${String(covered)} of it was covered` }
    })
  },
})
const COVERS: readonly Cover[] = ['none', 'half', 'full']

function under(host: Host, cover: Cover): readonly Cell[] {
  const setting: Setting = { host, cover }
  const name = (way: string) => `${host}, ${cover}: ${way}`
  const cells = [
    cellOf({
      name: name('click'),
      setting,
      try: scene => ({ steps: [click(scene.at('button'))] }),
      want: 1,
      got: informed('button'),
    }),
    cellOf({
      name: name('scroll'),
      setting,
      try: scene => ({ steps: [{ act: 'scroll', spot: scene.at('scroll'), value: -40 }] }),
      want: 'further down',
      got: held => held['scrolled'],
      right: got => Number(got) > 0,
    }),
    cellOf({
      name: name('drag'),
      setting,
      try: (scene, at) => ({ steps: drag(scene, targetAt(at)) }),
      want: targetAt,
      got: held => held['slider'],
      right: near(0.05),
    }),
    cellOf({
      name: name('select'),
      setting,
      try: scene => {
        const [x, y, , height] = scene.places['words']!
        const line = y + Math.min(9, height / 2)
        return { steps: [turn, { act: 'drag', spot: [x + 8, line], to: [x + 180, line] }, rest] }
      },
      want: 'words with "quick" in them',
      got: held => held['words-selected'],
      right: got => String(got).includes('quick'),
    }),
  ]
  return cells.map(cell => lying(cover, cell))
}

export const covered: Topic = {
  about:
    'click, scroll, drag and select under the window of the person: beside it, half and all of it under it',
  each: 8,
  cells: HOSTS.flatMap(host => COVERS.flatMap(cover => under(host, cover))),
}

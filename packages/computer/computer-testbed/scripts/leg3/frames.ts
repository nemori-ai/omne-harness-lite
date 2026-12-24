// Topics 7 and 8: a window taken away, brought back, made bigger and closed; and where a file opens that is given to an
// application which is already open.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { landedRow, within } from '../../src/readings.ts'
import { near } from '../../src/rows.ts'
import type { Cell, Topic } from './run.ts'
import type { Host, Setting, Step } from './scenes.ts'
import { cellOf, pause, rest, turn } from './ways.ts'

const TITLE: Readonly<Record<Host, string>> = {
  native: 'Testbed bench',
  web: 'Testbed bench',
  modern: 'Testbed modern',
}
const FRAME = [380, 150, 520, 560]

function windowOf(host: Host): readonly Cell[] {
  const setting: Setting = { host }
  const on = { role: 'AXWindow', title: TITLE[host] }
  const small = (yes: boolean): Step => ({ act: 'set', on, name: 'AXMinimized', yes })
  const got = (held: Readonly<Record<string, unknown>>) => held['minimized']
  const cells = [
    cellOf({
      name: `${host}: take away`,
      setting,
      try: () => ({ prepare: [pause(500)], steps: [small(true), pause(900)] }),
      want: true,
      got,
    }),
    cellOf({
      name: `${host}: bring back`,
      setting,
      try: () => ({
        order: { minimized: true },
        prepare: [pause(900)],
        steps: [small(false), pause(900)],
      }),
      want: false,
      got,
    }),
    cellOf({
      name: `${host}: move and make bigger`,
      setting,
      try: () => ({ prepare: [pause(500)], steps: [{ act: 'frame', on, to: FRAME }, pause(300)] }),
      want: FRAME,
      got: held => held['frame'],
      right: got => Array.isArray(got) && got.every((one, at) => near(2)(one, FRAME[at])),
    }),
  ]
  const close = cellOf({
    name: `${host}: close`,
    setting,
    try: () => ({
      prepare: [pause(500)],
      steps: [
        { act: 'perform', on: { ...on, under: 'AXCloseButton' }, name: 'AXPress' },
        pause(300),
      ],
    }),
    want: false,
    got: held => held['visible'],
  })
  return host === 'native' ? [...cells, close] : cells
}

export const frames: Topic = {
  about: 'a window taken away, brought back, moved and closed behind the person',
  each: 8,
  cells: (['native', 'modern', 'web'] as const).flatMap(windowOf),
}

const paperOf = (name: string, at: number) => `${name.replaceAll(/\W+/g, '-')}-${String(at)}.txt`
/** Whether the window of the document ended over that of the person, by the last order the witness saw. */
const landing = (cell: Cell): Cell => ({
  ...cell,
  run: async (run, scene, count) => {
    const rows = await cell.run(run, scene, count)
    const opened = scene.subject.window.lines().filter(line => line.kind === 'opened')
    const witness = scene.witness.lines()
    return rows.map(row => {
      const own = opened.findLast(
        line => line['file'] === paperOf(cell.name, row.at) && within(row, line),
      )
      const id = own === undefined ? undefined : Number(own['window'])
      return landedRow(row, witness, { opened: id, work: scene.work })
    })
  },
})

const document = (name: string, before: readonly Step[], after: readonly Step[]): Cell => ({
  name,
  setting: { host: 'native', documents: true },
  run: async (run, scene, count) => {
    const cell = cellOf({
      name,
      setting: scene.setting,
      try: (_scene, at) => {
        const path = join(run.directory, paperOf(name, at))
        writeFileSync(path, `paper ${String(at)}\n`)
        return { steps: [...before, { act: 'open', path: [path] }, pause(1200), ...after] }
      },
      want: 1,
      got: held => held['documents'],
    })
    return landing(cell).run(run, scene, count)
  },
})

export const documents: Topic = {
  about:
    'a file given to an application that is open already: over or under the window of the person',
  each: 20,
  cells: [
    document('left alone before', [], []),
    document('told it was active before', [turn], [rest]),
  ],
}

// Topic 2: English, digits and Chinese written into three kinds of box while the person composes with their own method.
import { besideComposing } from '../../src/rows.ts'
import type { Cell, Run, Topic } from './run.ts'
import type { Scene, Setting } from './scenes.ts'
import { cellOf, click, focus, pause, rest, SENTENCE, tab, turn, typed } from './ways.ts'

const native: Setting = { host: 'native', typing: 'han' }
const web: Setting = { host: 'web', typing: 'han' }

const composing = (cell: Cell): Cell => ({
  ...cell,
  run: async (run: Run, scene: Scene, count: number) => {
    const rows = await cell.run(run, scene, count)
    const [window, witness] = [scene.person.window.lines(), scene.witness.lines()]
    return rows.map(row => besideComposing(row, { window, witness }))
  },
})
/** One word of the person takes about half a second: a try has to be longer than that, or it may fall between two. */
const settleMs = 400

export const pinyin: Topic = {
  about: `writing "${SENTENCE}" while the person has a Chinese input method and composes with it`,
  each: 20,
  cells: [
    cellOf({
      name: 'native: one line',
      setting: native,
      try: () => ({ steps: [turn, focus('field'), pause(40), typed(SENTENCE), tab, rest] }),
      want: SENTENCE,
      settleMs,
      got: held => held['named'],
    }),
    cellOf({
      name: 'native: many lines',
      setting: native,
      try: () => ({ steps: [turn, focus('area'), pause(40), typed(SENTENCE), rest] }),
      want: SENTENCE,
      settleMs,
      got: held => held['area'],
    }),
    cellOf({
      name: 'web: many lines',
      setting: web,
      try: scene => ({ steps: [click(scene.at('area')), pause(200), typed(SENTENCE)] }),
      want: SENTENCE,
      settleMs,
      got: held => held['area'],
    }),
  ].map(composing),
}

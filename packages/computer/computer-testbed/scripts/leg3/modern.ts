// Topic 4: which way each control of a SwiftUI window can be worked.
import { hostingRow } from '../../src/readings.ts'
import { near } from '../../src/rows.ts'
import type { Cell, Topic } from './run.ts'
import type { Setting, Step } from './scenes.ts'
import { cellOf, focus, pause, press, rest, SENTENCE, tab, turn, typed } from './ways.ts'

const setting: Setting = { host: 'modern' }
const on = (id: string) => ({ on: { id } })
const second = { on: { title: 'Second', role: 'AXRadioButton' } }

const way = (
  name: string,
  steps: readonly Step[],
  key: string,
  want: unknown,
  right?: (got: unknown, want: unknown) => boolean,
): Cell =>
  cellOf({
    name,
    setting,
    try: () => ({ steps }),
    want,
    got: held => held[key],
    ...(right === undefined ? {} : { right }),
  })

/** Not a try but a reading: what the window says of itself, among it whether SwiftUI gives itself away. */
const reading: Cell = {
  name: 'what it says of itself',
  setting,
  most: 1,
  run: async (_run, scene) => {
    const { evidence } = await scene.act([{ steps: [{ act: 'tree' }] }])
    return [hostingRow(evidence.acts)]
  },
}

export const modern: Topic = {
  about: 'each control of a SwiftUI window by each way there is',
  each: 8,
  cells: [
    reading,
    way(
      'field: keys',
      [turn, focus('field'), pause(40), typed(SENTENCE), tab, rest],
      'field',
      SENTENCE,
    ),
    way(
      'field: click, then keys',
      [turn, { act: 'click', ...on('field') }, pause(80), typed(SENTENCE), tab, rest],
      'field',
      SENTENCE,
    ),
    way(
      'field: set the value',
      [{ act: 'set', ...on('field'), text: SENTENCE }],
      'field',
      SENTENCE,
    ),
    way(
      'editor: keys',
      [turn, focus('editor'), pause(40), typed(SENTENCE), rest],
      'editor',
      SENTENCE,
    ),
    way(
      'editor: set the value',
      [{ act: 'set', ...on('editor'), text: SENTENCE }],
      'editor',
      SENTENCE,
    ),
    way(
      'picker: type the name',
      [turn, focus('choice'), pause(60), typed('New York'), pause(1800), rest],
      'choice',
      'New York',
    ),
    way('list: click a row', [turn, { act: 'click', ...on('row-2') }, rest], 'rows', [2]),
    way(
      'list: set the rows',
      [{ act: 'set', ...on('rows'), name: 'AXSelectedRows', many: [1, 3] }],
      'rows',
      [1, 3],
    ),
    way(
      'list: click two with command',
      [
        turn,
        { act: 'click', ...on('row-1') },
        pause(100),
        { act: 'click', ...on('row-3'), flags: ['command'] },
        pause(400),
        rest,
      ],
      'rows',
      [1, 3],
    ),
    way(
      'list: double click',
      [turn, { act: 'click', ...on('row-2'), count: 2 }, rest],
      'doubled',
      1,
    ),
    way('list: its own action', [{ act: 'perform', ...on('row-2'), name: 'Flag' }], 'flagged', 1),
    way('toggle: press', [press('on')], 'on', true),
    way('toggle: click', [{ act: 'click', ...on('on') }], 'on', true),
    way('tab: press', [{ act: 'perform', ...second, name: 'AXPress' }], 'tab', 'Second'),
    way('tab: click', [{ act: 'click', ...second }], 'tab', 'Second'),
    way('button: press', [press('button')], 'pressed', 1),
    way('button: click', [{ act: 'click', ...on('button') }], 'pressed', 1),
    way(
      'slider: set the value',
      [{ act: 'set', ...on('slider'), value: 0.6 }],
      'slider',
      0.6,
      near(0.01),
    ),
    way(
      'slider: one step up',
      [{ act: 'perform', ...on('slider'), name: 'AXIncrement' }],
      'slider',
      'more than 0.05',
      got => Number(got) > 0.05,
    ),
  ],
}

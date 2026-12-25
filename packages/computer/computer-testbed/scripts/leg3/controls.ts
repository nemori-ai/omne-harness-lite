// Topics 9 and 10: counted clicks, several rows, what is set or pressed by name, and the same beside the person's own work.
import { informed, near } from '../../src/rows.ts'
import type { Cell, Topic } from './run.ts'
import type { Scene, Setting, Step } from './scenes.ts'
import { cellOf, click, pause, press, rest, turn } from './ways.ts'

type Told = Readonly<Record<string, unknown>>
type Ways = Readonly<{
  steps: (scene: Scene) => readonly Step[]
  got: string | ((held: Told) => unknown)
  want: unknown
  order?: Readonly<Record<string, unknown>>
  right?: (got: unknown, want: unknown) => boolean
  /** The part the application has to be told of; a value alone could be the echo of what was written. */
  informs?: string
}>
const cells = (
  label: string,
  setting: Setting,
  ways: Readonly<Record<string, Ways>>,
): readonly Cell[] =>
  Object.entries(ways).map(([name, { steps, got, want, order = {}, right, informs }]) =>
    cellOf({
      name: `${label}: ${name}`,
      setting,
      // A web engine builds what it says of itself only once it was asked for it.
      try: (scene, at) => ({
        order,
        prepare: setting.host === 'web' ? [{ act: 'wake' }, pause(at === 0 ? 1500 : 50)] : [],
        steps: steps(scene),
      }),
      want,
      got: typeof got === 'string' ? held => held[got] : got,
      ...(right === undefined ? {} : { right }),
      ...(informs === undefined ? {} : { informs }),
    }),
  )
const quick = (scene: Scene): readonly [number, number] => {
  const [x, y] = scene.places['words']!
  return [x + 48, y + 9]
}
const range = (informs: string): Ways => ({
  order: { area: 'The quick brown fox' },
  steps: () => [{ act: 'set', on: { id: 'area' }, name: 'AXSelectedTextRange', many: [4, 5] }],
  got: 'area-selected',
  want: 'quick',
  informs,
})
const slide: Ways = {
  steps: () => [{ act: 'set', on: { id: 'slider' }, value: 0.6 }],
  got: 'slider',
  want: 0.6,
  right: near(0.01),
  informs: 'slider',
}
const check: Ways = {
  steps: () => [press('check')],
  got: 'check',
  want: true,
  informs: 'check',
}
const radio: Ways = {
  steps: () => [press('radio-b')],
  got: 'radio',
  want: 'b',
  informs: 'radio-b',
}
const two =
  (flag: string): Ways['steps'] =>
  scene => [
    turn,
    click(scene.at('row-1')),
    pause(100),
    click(scene.at('row-3'), { flags: [flag] }),
    pause(500),
    rest,
  ]
const both: Readonly<Record<string, Ways>> = {
  'double click a word': {
    steps: scene => [turn, click(quick(scene), { count: 2 }), rest],
    got: held => String(held['words-selected']).trim(),
    want: 'quick',
  },
  'click two rows with command': { steps: two('command'), got: 'rows', want: [1, 3] },
  'click two rows with shift': { steps: two('shift'), got: 'rows', want: [1, 2, 3] },
}
const tabbed = (id: object): Ways => ({
  steps: () => [{ act: 'perform', on: id, name: 'AXPress' }],
  got: 'tab',
  want: 'Second',
  informs: 'tabs',
})

export const controls: Topic = {
  about:
    'double clicks, several rows, values and ranges that are set, presses, and actions of a second rank',
  each: 8,
  cells: [
    ...cells(
      'native',
      { host: 'native' },
      {
        ...both,
        'set the range of a text': range('area'),
        'double click a row': {
          steps: scene => [turn, click(scene.at('row-2'), { count: 2 }), rest],
          got: informed('doubled'),
          want: 1,
        },
        'set the rows': {
          steps: () => [{ act: 'set', on: { id: 'rows' }, name: 'AXSelectedRows', many: [2, 4] }],
          got: 'rows',
          want: [2, 4],
          informs: 'rows',
        },
        'set the slider': slide,
        'press a button': { steps: () => [press('button')], got: informed('button'), want: 1 },
        'press a checkbox': check,
        'press a radio button': radio,
        'press a tab': tabbed({ title: 'Second', role: 'AXRadioButton' }),
        'one step of a stepper': {
          steps: () => [{ act: 'perform', on: { id: 'stepper' }, name: 'AXIncrement' }],
          got: 'stepper',
          want: 1,
          informs: 'stepper',
        },
        'an action of its own': {
          steps: () => [{ act: 'perform', on: { id: 'tile' }, name: 'Flag' }],
          got: 'flagged',
          want: 1,
        },
      },
    ),
    ...cells(
      'web',
      { host: 'web' },
      {
        ...both,
        'set the range of a text': range('area-selected'),
        'press a button': { steps: () => [press('button')], got: 'pressed', want: 1 },
        'press a checkbox': check,
        'press a radio button': radio,
        'press a tab': tabbed({ id: 'tab-Second' }),
      },
    ),
  ],
}

const menu =
  (name: string): Ways['steps'] =>
  () => [{ act: 'menu', path: ['File', name] }]
export const shared: Topic = {
  about:
    'the ways without a click or a key, in one window of the application the person is typing in',
  each: 20,
  cells: [
    ...cells(
      'native, same application',
      { host: 'native', same: true },
      {
        'press a button': { steps: () => [press('button')], got: informed('button'), want: 1 },
        'press a checkbox': check,
        'set the range of a text': range('area'),
        'set the slider': slide,
        'a command with one place to go': { steps: menu('Mark'), got: 'marked', want: 1 },
        'a command for the window in use': {
          steps: menu('Stamp'),
          got: held => ({ bench: held['stamped-bench'], work: held['stamped-work'] }),
          want: { bench: 1, work: 0 },
        },
      },
    ),
    ...cells(
      'web, same application',
      { host: 'web', same: true },
      {
        'press a button': { steps: () => [press('button')], got: 'pressed', want: 1 },
        'set the range of a text': range('area-selected'),
        'a command with one place to go': { steps: menu('Mark'), got: 'marked', want: 1 },
      },
    ),
  ],
}

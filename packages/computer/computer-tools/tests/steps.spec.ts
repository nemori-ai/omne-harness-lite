import { tree } from '@omne-harness/tool-definitions/authoring'
import { describe, expect, it } from 'vitest'
import { stepsOf } from '../src/steps.ts'

const DOES =
  'do is one of click, fill, press, pick, set, select, menu, scroll, action, window, hover, drag, wait'
const SPOT =
  'needs on: the reference of an element, or the words on it, or [x, y] in the last picture of the window'
const read = (...steps: unknown[]) => stepsOf(tree(steps))

describe('the steps of an act', () => {
  it('are read with what goes without saying filled in', () => {
    expect(
      read(
        { do: 'click', on: 'w:a' },
        { do: 'fill', on: 'w:b', text: '' },
        { do: 'press', key: 'tab' },
      ),
    ).toEqual([
      { do: 'click', on: 'w:a', times: 1, held: [] },
      { do: 'fill', on: 'w:b', text: '', where: 'all', finish: 'leave' },
      { do: 'press', key: 'tab', held: [] },
    ])
  })

  it('are read with everything said', () => {
    expect(
      read(
        { do: 'click', on: 'w:a', times: 2, held: ['shift', 'Command', 'cmd'] },
        { do: 'fill', on: 'w:b', text: 'x', where: 'end', finish: 'enter' },
      ),
    ).toEqual([
      { do: 'click', on: 'w:a', times: 2, held: ['shift', 'cmd'] },
      { do: 'fill', on: 'w:b', text: 'x', where: 'end', finish: 'enter' },
    ])
  })

  it.each([
    [
      { do: 'click', on: [12, 34.5] },
      { do: 'click', on: [12, 34.5], times: 1, held: [] },
    ],
    [
      { do: 'pick', on: 'w:a', option: 'Two' },
      { do: 'pick', on: 'w:a', option: 'Two' },
    ],
    [
      { do: 'set', on: 'w:a', to: 0.5 },
      { do: 'set', on: 'w:a', to: 0.5 },
    ],
    [
      { do: 'set', on: 'w:a', to: true },
      { do: 'set', on: 'w:a', to: 'on' },
    ],
    [
      { do: 'set', on: 'w:a', to: 'off' },
      { do: 'set', on: 'w:a', to: 'off' },
    ],
    [
      { do: 'select', on: 'w:a' },
      { do: 'select', on: 'w:a', text: null },
    ],
    [
      { do: 'select', on: 'w:a', text: 'x' },
      { do: 'select', on: 'w:a', text: 'x' },
    ],
    [
      { do: 'menu', path: [' File ', 'Save'] },
      { do: 'menu', path: ['File', 'Save'], on: null },
    ],
    [
      { do: 'menu', path: ['Rename'], on: 'w:a' },
      { do: 'menu', path: ['Rename'], on: 'w:a' },
    ],
    [
      { do: 'menu', path: ['Sort', 'By name'], on: [3, 4] },
      { do: 'menu', path: ['Sort', 'By name'], on: [3, 4] },
    ],
    [{ do: 'scroll' }, { do: 'scroll', on: null, by: 'down', pages: 1 }],
    [
      { do: 'scroll', on: 'w:a' },
      { do: 'scroll', on: 'w:a', by: 'view', pages: 1 },
    ],
    [
      { do: 'scroll', on: 'w:a', by: 'up', pages: 3 },
      { do: 'scroll', on: 'w:a', by: 'up', pages: 3 },
    ],
    [
      { do: 'action', on: 'w:a', name: 'Flag' },
      { do: 'action', on: 'w:a', name: 'Flag' },
    ],
    [
      { do: 'window', to: 'minimized' },
      { do: 'window', to: 'minimized' },
    ],
    [
      { do: 'window', to: [800, 600] },
      { do: 'window', to: [800, 600] },
    ],
    [
      { do: 'hover', on: [5, 6] },
      { do: 'hover', on: [5, 6] },
    ],
    [
      { do: 'drag', from: [1, 2], to: [5, 6], via: [[3, 4]] },
      { do: 'drag', from: [1, 2], to: [5, 6], via: [[3, 4]] },
    ],
    [
      { do: 'click', on: [5, 6], times: 3, seconds: 1.5 },
      { do: 'click', on: [5, 6], times: 3, held: [], seconds: 1.5 },
    ],
    [
      { do: 'press', key: 'left', seconds: 2 },
      { do: 'press', key: 'left', held: [], seconds: 2 },
    ],
    [
      { do: 'scroll', on: [5, 6], held: ['cmd'], by: 'up' },
      { do: 'scroll', on: [5, 6], held: ['cmd'], by: 'up', pages: 1 },
    ],
    [
      { do: 'wait', until: 'still' },
      { do: 'wait', until: 'still', text: null, seconds: 10 },
    ],
    [
      { do: 'wait', until: 'gone', text: 'Loading', seconds: 30 },
      { do: 'wait', until: 'gone', text: 'Loading', seconds: 30 },
    ],
    [
      { do: 'drag', from: 'w:a', to: [5, 6] },
      { do: 'drag', from: 'w:a', to: [5, 6] },
    ],
  ])('take what it says and no more: %j', (written, step) => {
    expect(read(written)).toEqual([step])
  })

  it.each([
    [{ key: 'cmd+s' }, 's', ['cmd']],
    [{ key: 'Ctrl + Alt + Del' }, 'forward-delete', ['control', 'option']],
    [{ key: 'Cmd+Shift+Z', held: ['shift'] }, 'z', ['cmd', 'shift']],
    [{ key: 's', held: ['cmd'] }, 's', ['cmd']],
    [{ key: 'Enter' }, 'return', []],
    [{ key: 'Backspace' }, 'delete', []],
    [{ key: 'ArrowLeft' }, 'left', []],
    [{ key: 'uparrow' }, 'up', []],
    [{ key: 'PgUp' }, 'page-up', []],
    [{ key: 'pgdn' }, 'page-down', []],
    [{ key: 'SpaceBar' }, 'space', []],
    [{ key: 'cmd+minus' }, '-', ['cmd']],
    [{ key: 'left-arrows' }, 'left-arrows', []],
    [{ key: ' cmd++ ' }, '+', ['cmd']],
    [{ key: 'left_arrow' }, 'left', []],
    [{ key: 'Page Up' }, 'page-up', []],
    [{ key: 'cmd++' }, '+', ['cmd']],
    [{ key: 'cmd+plus' }, '+', ['cmd']],
    [{ key: '+' }, '+', []],
    [{ key: '_' }, '_', []],
  ])('take a key the way it is commonly written: %j', (written, key, held) => {
    expect(read({ do: 'press', ...written })).toEqual([{ do: 'press', key, held }])
  })

  it.each([
    [{}, DOES],
    [{ do: 'wave' }, DOES],
    [
      { do: 'type', text: 'x' },
      `${DOES}; to write text use fill with on and text, for a key press with key`,
    ],
    ['click', 'a step is an object'],
    [{ do: 'click' }, `click ${SPOT}`],
    [{ do: 'click', on: { x: 1, y: 2 } }, `click ${SPOT}`],
    [{ do: 'click', on: [1] }, `click ${SPOT}`],
    [{ do: 'click', on: [1, -2] }, `click ${SPOT}`],
    [{ do: 'click', on: 'w:a', times: 4 }, 'click times is 1, 2 or 3'],
    [{ do: 'click', on: 'w:a', times: '2' }, 'click times is 1, 2 or 3'],
    [
      { do: 'click', on: 'w:a', held: ['fn'] },
      'click held is a list of cmd, shift, option, control',
    ],
    [
      { do: 'click', on: 'w:a', held: 'cmd' },
      'click held is a list of cmd, shift, option, control',
    ],
    [{ do: 'click', on: 'w:a', held: [1] }, 'click held is a list of cmd, shift, option, control'],
    [{ do: 'click', on: 'w:a', text: 'x' }, 'click takes on, times, held, seconds, not text'],
    [{ do: 'fill', text: 'x' }, `fill ${SPOT}`],
    [{ do: 'pick', option: 'x' }, 'pick needs on: the reference of an element, or the words on it'],
    [{ do: 'pick', on: 'w:a' }, 'pick needs option, as the list shows it'],
    [{ do: 'set', to: 1 }, 'set needs on: the reference of an element, or the words on it'],
    [{ do: 'set', on: 'w:a', to: 'half' }, 'set needs to: a number, "on" or "off"'],
    [{ do: 'select' }, 'select needs on: the reference of an element, or the words on it'],
    [{ do: 'menu', path: ['File'] }, expect.stringContaining('such as ["File", "Save"]')],
    [{ do: 'menu', path: [], on: 'w:a' }, expect.stringContaining('such as ["Rename"]')],
    [{ do: 'menu', path: ['Rename'], on: 7 }, expect.stringContaining('menu on is the reference')],
    [{ do: 'menu', path: 'File' }, expect.stringContaining('such as ["File", "Save"]')],
    [{ do: 'scroll', by: 'view' }, 'scroll by is one of down, up, left, right, or view with on'],
    [{ do: 'scroll', pages: 21 }, 'scroll pages is 1 to 20'],
    [{ do: 'scroll', pages: 0.5 }, 'scroll pages is 1 to 20'],
    [
      { do: 'action', name: 'x' },
      'action needs on: the reference of an element, or the words on it',
    ],
    [{ do: 'action', on: 'w:a' }, 'action needs name: what the element lists'],
    [{ do: 'window', to: 'large' }, expect.stringContaining('its size as [width, height]')],
    [
      { do: 'hover' },
      'hover needs on: the reference of an element, or the words on it, or [x, y] in the last picture of the window',
    ],
    [{ do: 'wait', until: 'appears' }, expect.stringContaining('needs text')],
    [{ do: 'wait', text: 'x', seconds: 31 }, 'wait seconds is at most 30'],
    [{ do: 'wait', until: 'still', seconds: 0 }, 'wait seconds is at most 30'],
    [{ do: 'wait', until: 'still', seconds: 'x' }, 'wait seconds is at most 30'],
    [{ do: 'click', on: 'w:a', seconds: 'x' }, expect.stringContaining('up to 10')],
    [{ do: 'scroll', pages: 0 }, 'scroll pages is 1 to 20'],
    [{ do: 'scroll', pages: 'x' }, 'scroll pages is 1 to 20'],
    [{ do: 'drag', from: 'w:a', to: 'w:b', via: 'x' }, expect.stringContaining('1 to 200')],
    [
      { do: 'drag', from: 'w:a', to: 'w:b', via: [[1, 2], 'w:c'] },
      expect.stringContaining('1 to 200'),
    ],
    [{ do: 'wait', until: 'ready' }, 'wait until is one of appears, gone, still'],
    [{ do: 'click', on: 'w:a', seconds: 11 }, expect.stringContaining('up to 10')],
    [{ do: 'press', key: 'a', seconds: 0 }, expect.stringContaining('up to 10')],
    [
      { do: 'drag', from: 'w:a', to: 'w:b', via: ['w:c'] },
      'drag via is a list of 1 to 200 places [x, y] on the way',
    ],
    [{ do: 'drag', from: 'w:a', to: 'w:b', via: [] }, expect.stringContaining('1 to 200')],
    [{ do: 'scroll', on: [1, 2], by: 'view' }, expect.stringContaining('or view with on')],
    [{ do: 'scroll', on: 7 }, 'scroll on is the reference of an element, or [x, y]'],
    [{ do: 'scroll', held: 'cmd' }, 'scroll held is a list of cmd, shift, option, control'],
    [{ do: 'drag', from: 'w:a' }, 'drag needs from and to, each a reference or [x, y]'],
    [{ do: 'fill', on: 'w:a' }, 'fill needs text'],
    [{ do: 'fill', on: 'w:a', text: 'x', where: 'start' }, 'fill where is one of all, end'],
    [{ do: 'fill', on: 'w:a', text: 'x', finish: 1 }, 'fill finish is one of leave, enter, stay'],
    [{ do: 'press' }, 'press needs key'],
    [
      { do: 'press', key: 's', held: ['fn'] },
      'press held is a list of cmd, shift, option, control',
    ],
    [{ do: 'press', key: 'cmd+' }, expect.stringContaining('such as cmd+s')],
    [{ do: 'press', key: 'fn+s' }, expect.stringContaining('such as cmd+s')],
  ])('are refused with what is wrong: %j', (step, why) => {
    const said = read({ do: 'press', key: 'a' }, step)
    expect(said).toMatch(/^step 2: /u)
    expect((said as string).slice('step 2: '.length)).toEqual(why)
  })

  it('take as much as they say that they take, and no more', () => {
    const via = (count: number) => Array.from({ length: count }, () => [1, 2])
    const drag = (count: number) => read({ do: 'drag', from: 'w:a', to: 'w:b', via: via(count) })
    expect(drag(200)).toMatchObject([{ via: via(200) }])
    expect(drag(201)).toContain('1 to 200')
    expect(read({ do: 'scroll', pages: 20 })).toMatchObject([{ pages: 20 }])
    expect(read({ do: 'press', key: 'a', seconds: 10 })).toMatchObject([{ seconds: 10 }])
  })

  it.each([
    ['key', 'press'],
    ['double_click', 'times 2'],
    ['triple_click', 'times 3'],
    ['long_press', 'seconds'],
    ['right_click', 'menu'],
    ['move', 'hover'],
    ['sleep', 'wait'],
  ])('that other tools call %s are named here', (does, named) => {
    expect((read({ do: does }) as string).split('; ')[1]).toContain(named)
  })

  it('are no fewer than one and no more than twenty', () => {
    const many = (count: number) =>
      read(...Array.from({ length: count }, () => ({ do: 'press', key: 'a' })))
    expect(many(20)).toHaveLength(20)
    for (const not of [many(0), many(21), stepsOf(undefined)])
      expect(not).toBe('it is a list of 1 to 20 steps')
  })
})

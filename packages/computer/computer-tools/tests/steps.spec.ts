import { tree } from '@omne-harness/tool-definitions/authoring'
import { describe, expect, it } from 'vitest'
import { stepsOf } from '../src/steps.ts'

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
    [{ key: 'cmd+s' }, 's', ['cmd']],
    [{ key: 'Ctrl + Alt + Del' }, 'forward-delete', ['control', 'option']],
    [{ key: 'Cmd+Shift+Z', held: ['shift'] }, 'z', ['cmd', 'shift']],
    [{ key: 's', held: ['cmd'] }, 's', ['cmd']],
    [{ key: 'Enter' }, 'return', []],
    [{ key: 'Backspace' }, 'delete', []],
    [{ key: 'ArrowLeft' }, 'left', []],
  ])('take a key the way it is commonly written: %j', (written, key, held) => {
    expect(read({ do: 'press', ...written })).toEqual([{ do: 'press', key, held }])
  })

  it.each([
    [{}, 'do is one of click, fill, press'],
    [{ do: 'drag' }, 'do is one of click, fill, press'],
    ['click', 'a step is an object'],
    [{ do: 'click' }, 'click needs on: the reference of an element'],
    [{ do: 'click', on: { x: 1, y: 2 } }, 'click needs on: the reference of an element'],
    [{ do: 'click', on: 'w:a', times: 3 }, 'click times is 1 or 2'],
    [{ do: 'click', on: 'w:a', times: '2' }, 'click times is 1 or 2'],
    [
      { do: 'click', on: 'w:a', held: ['fn'] },
      'click held is a list of cmd, shift, option, control',
    ],
    [
      { do: 'click', on: 'w:a', held: 'cmd' },
      'click held is a list of cmd, shift, option, control',
    ],
    [{ do: 'click', on: 'w:a', held: [1] }, 'click held is a list of cmd, shift, option, control'],
    [{ do: 'click', on: 'w:a', text: 'x' }, 'click takes on, times, held, not text'],
    [{ do: 'fill', text: 'x' }, 'fill needs on: the reference of an element'],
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

  it('are no fewer than one and no more than twenty', () => {
    const many = (count: number) =>
      read(...Array.from({ length: count }, () => ({ do: 'press', key: 'a' })))
    expect(many(20)).toHaveLength(20)
    for (const not of [many(0), many(21), stepsOf(undefined)])
      expect(not).toBe('steps is a list of 1 to 20 steps')
  })
})

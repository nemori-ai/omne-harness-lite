import { describe, expect, it } from 'vitest'
import { passedOnCall } from '../src/index.ts'

const execute = (params: unknown) => passedOnCall('Tools', { command: 'execute', params })

describe('经 Tools 转给别的工具的一次调用', () => {
  it('没有命令的目标：参数照原样；命令型目标：命令与参数一起', () => {
    expect(execute({ name: 'dice__roll', command: null, arguments: { count: 3 } })).toMatchObject({
      name: 'dice__roll',
      arguments: { count: 3 },
    })
    expect(execute({ name: 'dice__roll', command: 'roll', arguments: { count: 2 } })).toMatchObject(
      { name: 'dice__roll', arguments: { command: 'roll', params: { count: 2 } } },
    )
    expect(execute({ name: 'dice__roll', command: 'roll' })?.arguments).toEqual({
      command: 'roll',
      params: {},
    })
    expect(execute({ name: 'dice__roll' })?.arguments).toBeNull()
  })

  it('写在 params 外面的栏与写在里面的一样算；两处都写了的，工具不收，也就没有转给谁', () => {
    const inside = execute({ name: 'dice__roll', command: 'roll', arguments: { count: 2 } })
    const beside = { name: 'dice__roll', arguments: { count: 2 } }
    expect(
      passedOnCall('Tools', { command: 'execute', params: { command: 'roll' }, ...beside }),
    ).toMatchObject({ name: 'dice__roll', arguments: inside?.arguments })
    expect(passedOnCall('Tools', { command: 'execute', ...beside })).toMatchObject({
      name: 'dice__roll',
      arguments: { count: 2 },
    })
    expect(passedOnCall('Tools', { command: 'execute', params: 'x', ...beside })).toBeNull()
    expect(
      passedOnCall('Tools', { command: 'execute', params: { name: 'dice__roll' }, ...beside }),
    ).toBeNull()
  })

  it('结果里 Tools 自己写的块不算目标的', () => {
    const call = execute({ name: 'dice__roll' })
    expect(
      ['Tools.status', 'plugin.result', undefined].map(block => call?.notItsBlock(block)),
    ).toEqual([true, false, false])
  })

  it.each([
    ['别的工具', 'Other', { command: 'execute', params: { name: 'dice__roll' } }],
    ['别的命令', 'Tools', { command: 'search', params: { query: 'dice', name: 'x' } }],
    ['还没说给谁', 'Tools', { command: 'execute', params: { name: '' } }],
    ['还没写到参数', 'Tools', { command: 'execute' }],
    ['什么都没写', 'Tools', null],
    ['不是对象', 'Tools', ['execute']],
  ])('%s：没有转给谁', (_, name, args) => {
    expect(passedOnCall(name, args)).toBeNull()
  })
})

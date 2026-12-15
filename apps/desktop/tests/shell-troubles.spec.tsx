// @vitest-environment happy-dom
import { Context } from '@deepseek-ai/cordis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { render } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { Item, Troubles } from '../src/page/shell/item.tsx'
import { DesktopShell, shellPlugin } from '../src/page/shell/service.ts'
import { runAction } from '../src/page/shell/dispatch.ts'
import { shellKeys } from '../src/page/shell/keys.ts'
import { createShellState } from '../src/page/shell/state.ts'

const login = {
  state: () => 'signed-in' as const,
  subscribe: () => () => undefined,
  login: async () => 'signed-in' as const,
  logout: async () => 'signed-out' as const,
}

async function shellOf(): Promise<DesktopShell> {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(shellPlugin(createShellState(login)))
  return root.get('shell') as unknown as DesktopShell
}

const Boom = (): never => {
  throw new Error('the plugin drew nothing')
}

describe('一块画出错时，外壳把它记成这个位置的一条读不懂的地方', () => {
  it('写明点、标识、哪一刻与那句话，并且不说是谁放的', async () => {
    const shell = await shellOf()
    expect(shell.described().troubles).toEqual([])
    const drawn = render(
      <Troubles.Provider value={(point, id, moment) => shell.told(point, id, moment)}>
        <Item at={{ point: 'shell.pages', id: 'weather' }} render={() => <Boom />} />
      </Troubles.Provider>,
    )
    const [only] = shell.described().troubles
    expect(only).toEqual({
      point: 'shell.pages',
      key: '',
      id: 'weather',
      at: [],
      given: 'Error: the plugin drew nothing',
      allows: 'a drawing that draws without throwing',
      moment: 'draw',
    })
    drawn.unmount()
  })

  it('画得出来的一块什么都不记', async () => {
    const shell = await shellOf()
    const drawn = render(
      <Troubles.Provider value={(point, id, moment) => shell.told(point, id, moment)}>
        <Item at={{ point: 'shell.pages', id: 'calm' }} render={() => <span>ok</span>} />
      </Troubles.Provider>,
    )
    expect(shell.described().troubles).toEqual([])
    drawn.unmount()
  })
})

describe('一个动作跑出错时，外壳同样记成这个位置的一条', () => {
  it('写明 shell.actions、动作的标识与 event 这一刻', async () => {
    const shell = await shellOf()
    const state = createShellState(login)
    state.slots.bind(shell as never)
    const broken = {
      id: 'faulty.greet',
      title: '问个好',
      group: 'plugin',
      kind: 'command' as const,
      order: 1,
      available: () => true as const,
      run: () => {
        throw new Error('the button did nothing')
      },
    }
    runAction(broken, shellKeys(state))
    const [only] = shell.described().troubles
    expect(only).toMatchObject({
      point: 'shell.actions',
      id: 'faulty.greet',
      moment: 'event',
      given: 'Error: the button did nothing',
    })
  })
})

// The words the topics are written in: a way of acting, what the window should hold afterwards, and whether it does.
import { rowOf, type Aim } from '../../src/rows.ts'
import type { Cell } from './run.ts'
import type { Scene, Setting, Step, Try } from './scenes.ts'

export const SENTENCE = 'fox 42 你好'
const TAB = 48

export const turn: Step = { act: 'turn' }
export const rest: Step = { act: 'rest' }
export const pause = (ms: number): Step => ({ act: 'wait', ms })
export const typed = (text: string): Step => ({ act: 'type', text })
export const tab: Step = { act: 'key', code: TAB }
export const press = (id: string): Step => ({ act: 'perform', on: { id }, name: 'AXPress' })
export const focus = (id: string): Step => ({
  act: 'set',
  on: { id },
  name: 'AXFocused',
  yes: true,
})
export const click = (spot: readonly [number, number], more: object = {}): Step => ({
  act: 'click',
  spot,
  ...more,
})

type Way = Aim &
  Readonly<{
    name: string
    setting: Setting
    try: (scene: Scene, at: number) => Try
    settleMs?: number
  }>

export const cellOf = (way: Way): Cell => ({
  name: way.name,
  setting: way.setting,
  run: async (_run, scene, count) => {
    const tries = Array.from({ length: count }, (_, at) => way.try(scene, at))
    const { tried } = await scene.act(tries, way.settleMs)
    return tried.map(one => rowOf(way, one))
  },
})

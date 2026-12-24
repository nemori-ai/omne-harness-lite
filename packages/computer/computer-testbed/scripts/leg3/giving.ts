// Topic 12: the front was taken by the window that is acted on and is given back to a person who has no window open. Each
// way of putting the windows away is tried with the way to be used and, as a check, with the one known to open something.
import { givenBackRows } from '../../src/readings.ts'
import type { Cell, Topic } from './run.ts'
import { pause } from './ways.ts'

const AWAY = {
  'every window minimised': 'small',
  'no window at all': 'gone',
} as const

const cell = (away: keyof typeof AWAY, way: 'activate' | 'open'): Cell => ({
  name: `${away}: ${way === 'activate' ? 'activate' : 'open the application again'}`,
  setting: { host: 'native', typing: 'none', papers: true },
  run: async (_run, scene, count) => {
    const { evidence } = await scene.act(
      Array.from({ length: count }, () => ({
        prepare: [{ act: 'person', order: JSON.stringify({ put: 'open' }) }],
        ready: [{ act: 'person', order: JSON.stringify({ put: AWAY[away] }) }, pause(1000)],
        steps: [{ act: 'steal' }, { act: 'give-back', name: way }, pause(1500)],
      })),
    )
    return givenBackRows({
      ...evidence,
      target: scene.subject.pid,
      ...(way === 'open' ? { pulls: true } : {}),
    })
  },
})

export const giving: Topic = {
  about:
    'the front given back to a person whose windows are all minimised or closed: what comes up',
  each: 5,
  cells: (Object.keys(AWAY) as (keyof typeof AWAY)[]).flatMap(away => [
    cell(away, 'activate'),
    cell(away, 'open'),
  ]),
}

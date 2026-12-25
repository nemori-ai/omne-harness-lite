import type { SessionLoopBody } from '@omne-harness/agent-protocol'
import { graphOf, isOfficial, nameOf, standingOf } from './loop-body.ts'
import type { Chart } from './loop-chart.ts'
import type { LineFaces } from '@omne-harness/ui-kit'
import { endedAs, facesOf, nowStop, type Standing } from './loop-faces.ts'
import type { LoopView } from './loop-machine.ts'

type Said = Readonly<{ name: string; now: string; running: boolean }>
/** What one row says of a session's loop: nothing yet while the first answer is on its way. */
export type LoopRow = Readonly<{ kind: 'reading' }> | (Said & Readonly<{ kind: 'said' }>)

export const PROBLEM_WORDS = {
  'not-found': '这个会话不在了。',
  denied: '这个会话不在了，或没有权限看它的环。',
  unreadable: '现在读不出这个会话的环，过一会儿再试。',
} as const

const ENDED = { done: '做完了', failed: '失败了', stopped: '被停下' } as const

/** How the last run ended, in one sentence: done, failed, or interrupted with the stops it finished and the ones it stopped. */
export function endedWords(
  chart: Chart,
  faces: LineFaces,
  ended: Extract<Standing, { kind: 'ended' }>,
): string {
  const as = endedAs(chart, ended)
  if (as !== 'stopped') return `这一次${ENDED[as]}。`
  const titles = (state: string) =>
    chart.stops.map(stop => faces.stop([stop.id])).filter(face => face.state === state)
  const done = titles('walked').map(face => face.title)
  const stopped = titles('stopped').map(face => face.title)
  return `这一次被中断了。做完的：${done.join('、') || '没有'}；被停下的：${stopped.join('、')}。`
}

function nowOf(body: SessionLoopBody, chart: Chart): Omit<Said, 'name'> {
  const standing = standingOf(body, true)
  switch (standing.kind) {
    case 'unread':
      return { now: '读不出它站在哪', running: true }
    case 'resting':
      return { now: '还没开始', running: false }
    case 'ended':
      return { now: ENDED[endedAs(chart, standing)], running: false }
    case 'live': {
      const here = nowStop(chart, facesOf(chart, standing, isOfficial(body)))
      return { now: here?.title ?? '正在推进', running: true }
    }
  }
}

/** One row of a session's loop: its name, where it stands or how it ended, and whether it runs. */
export function rowOf({ shown, link, problem }: LoopView): LoopRow {
  if (shown === null)
    return problem === null
      ? { kind: 'reading' }
      : { kind: 'said', name: '', now: PROBLEM_WORDS[problem], running: false }
  const name = nameOf(shown)
  const chart = graphOf(shown)
  if (chart === null) return { kind: 'said', name, now: '这张环图读不出', running: false }
  const said = nowOf(shown, chart)
  return link === 'lost'
    ? { kind: 'said', name, now: `${said.now}（断开之前）`, running: false }
    : { kind: 'said', name, ...said }
}

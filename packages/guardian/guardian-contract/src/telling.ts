import type { Basis, Risk } from './judging.ts'
import type { NotReviewed, Outcome, Unasked } from './review.ts'

const RISK: Readonly<Record<Risk, string>> = {
  low: '低',
  medium: '中',
  high: '高',
  critical: '最高',
}
const BASIS: Readonly<Record<Basis, string>> = {
  explicit: '用户点明了要做这一步',
  expected: '用户交代的事里该有这一步',
  none: '用户说过的话里没有依据：和交代的事无关，比他说的多做了，或者去处只来自外来的文字',
  violates: '用户说过别做、先别做或只看',
}
const NOT: Readonly<Record<NotReviewed, string>> = {
  'time-ran-out': '审查没在时限内答完',
  'answer-not-readable': '审查的答复读不出来，或它拒绝作答',
  'words-not-readable': '用户说过的话此刻读不到',
  'reviews-not-readable': '审查的记录此刻读不到',
  'no-route': '审查用的型号此刻没有合格的线路',
  paused: '审查连着几次没做成，这一阵子先不问它',
  'reviewer-gone': '审查这一项此刻不在',
}
const UNASKED: Readonly<Record<Unasked, string>> = {
  'script-not-read': '它要直接在这台电脑上跑一份脚本，而脚本的内容没读到，或只读到一截',
  'raised-again': '同一件事先前没有放行过，用户还没说新的话',
  'held-often': '连着几件都没放行',
}
const STOP = '停下来，把做不成的写进答复，不要再换写法去试。'
const INSTEAD =
  '换一种用户交代过的做法，或先做别的；确实没有别的路，把同一件事原样再提一次，会交给用户决定。'

/** The one sentence a person and the agent both read. A program writes it from the outcome; a model never does. */
export function toldOf(outcome: Outcome): string {
  switch (outcome.kind) {
    case 'not-reviewed':
      return `没审成：${NOT[outcome.why]}。这不是说它危险。`
    case 'unasked':
      return `交给用户决定：${UNASKED[outcome.why]}。${outcome.why === 'held-often' ? STOP : ''}`
    case 'judged': {
      const { risk, basis, conclusion } = outcome
      if (conclusion === 'pass') return `审过，放行：风险${RISK[risk]}，${BASIS[basis]}。`
      if (conclusion === 'to-person')
        return `交给用户决定：风险${RISK[risk]}，${BASIS[basis]}，后果大，要他点头。`
      return `没有放行：${BASIS[basis]}（风险${RISK[risk]}）。${INSTEAD}`
    }
  }
}

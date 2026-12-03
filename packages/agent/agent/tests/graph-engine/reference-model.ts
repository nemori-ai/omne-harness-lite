// The transition rules of verification/graph-engine/GraphEngine.tla, line for line: the judge of the engine.
// Items are 1..n as in the model; a Bad switch breaks one rule so that the comparison can be seen to fail.

export type Join = 'settle' | 'first'
export type Bounds = Readonly<{ n: number; l: number; m: number; join: Join }>
export type Bad = Readonly<{ noBound?: boolean; noLimit?: boolean; keepLosers?: boolean }>
export type Asked = readonly [name: string, item: number]
export type ModelState = Readonly<{
  asked: readonly Asked[]
  top: string
  inst: Readonly<Record<number, string>>
  round: Readonly<Record<number, number>>
  won: number
  next: number
}>

const items = ({ n }: Bounds) => Array.from({ length: n }, (_, at) => at + 1)
const each = (bounds: Bounds, of: (item: number) => string | number) =>
  Object.fromEntries(items(bounds).map(item => [item, of(item)]))

export function initial(bounds: Bounds): ModelState {
  return {
    asked: [['P', 0]],
    top: 'P',
    inst: each(bounds, () => 'idle') as Record<number, string>,
    round: each(bounds, () => 0) as Record<number, number>,
    won: 0,
    next: 1,
  }
}

const open = (bounds: Bounds, s: ModelState) =>
  items(bounds).filter(item => ['A', 'B', 'X'].includes(s.inst[item]!))

export function stepOp(
  bounds: Bounds,
  bad: Bad,
  before: ModelState,
  k: number,
  answer: 'ok' | 'bad',
): ModelState {
  const { n, l, m, join } = bounds
  const asks = (s: ModelState, ...more: Asked[]): ModelState => ({
    ...s,
    asked: [...s.asked, ...more],
  })
  const stands = (s: ModelState, item: number, on: string): ModelState => ({
    ...s,
    inst: { ...s.inst, [item]: on },
  })
  const launchAll = (s: ModelState): ModelState =>
    s.next <= n && (bad.noLimit === true || open(bounds, s).length < l)
      ? launchAll(asks({ ...stands(s, s.next, 'A'), next: s.next + 1 }, ['A', s.next]))
      : s
  const close = (s: ModelState): ModelState =>
    s.top === 'map' && open(bounds, s).length === 0 && s.next > n
      ? asks({ ...s, top: 'S' }, ['S', 0])
      : s
  const afterEnd = (s: ModelState, item: number): ModelState => {
    if (!(join === 'first' && s.inst[item] === 'ok' && s.won === 0)) return close(launchAll(s))
    const losers =
      bad.keepLosers === true ? [] : items(bounds).filter(j => ['A', 'B'].includes(s.inst[j]!))
    const inst = { ...s.inst, ...Object.fromEntries(losers.map(j => [j, 'X'])) }
    return close(
      asks({ ...s, won: item, next: n + 1, inst }, ...losers.map((j): Asked => ['C', j])),
    )
  }
  const asked = before.asked[k - 1]
  if (asked === undefined) return { ...before, top: 'diverged' }
  const [name, item] = asked
  const withdrawn = before.inst[item] === 'X'
  switch (name) {
    case 'P':
      return answer === 'ok'
        ? close(launchAll({ ...before, top: 'map' }))
        : { ...before, top: 'failed' }
    case 'A':
      if (withdrawn) return close(stands(before, item, 'cancelled'))
      return answer === 'ok'
        ? asks(stands(before, item, 'B'), ['B', item])
        : afterEnd(stands(before, item, 'fail'), item)
    case 'B':
      if (withdrawn) return close(stands(before, item, 'cancelled'))
      if (answer === 'ok') return afterEnd(stands(before, item, 'ok'), item)
      return bad.noBound === true || before.round[item]! < m
        ? asks(
            {
              ...stands(before, item, 'A'),
              round: { ...before.round, [item]: before.round[item]! + 1 },
            },
            ['A', item],
          )
        : afterEnd(stands(before, item, 'fail'), item)
    case 'S':
      return answer === 'ok'
        ? asks({ ...before, top: 'F' }, ['F', 0])
        : { ...before, top: 'failed' }
    default:
      return before
  }
}

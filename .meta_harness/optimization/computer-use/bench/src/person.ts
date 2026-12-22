/** One thing the played person does, and one thing the person's own application received. Milliseconds on one clock. */
export type Input = Readonly<{ at: number; what: string }>

/** What the witness watched. `awake` is how long its sensors were live between `from` and `to`. */
export type Witness = Readonly<{
  from: number
  to: number
  awake: number
  contacts: readonly string[]
}>

export type Limits = Readonly<{
  /** How far the two clocks may disagree. */
  skew: number
  /** The longest an input may take before the person feels it. */
  delay: number
}>

export type Undisturbed = Readonly<{
  lost: number
  extra: number
  /** The longest an input took to arrive. `undefined` when none arrived. */
  slowest: number | undefined
  /** `unknown` when the witness did not cover the person's whole stretch: that never counts as undisturbed. */
  verdict: 'undisturbed' | 'disturbed' | 'unknown'
}>

const inOrder = (inputs: readonly Input[], which: string): void => {
  if (inputs.some((input, at) => at > 0 && input.at < inputs[at - 1]!.at))
    throw new Error(`the ${which} inputs are out of order`)
}

/** The longest common subsequence in which nothing arrives before it was done. */
function matched(
  sent: readonly Input[],
  got: readonly Input[],
  skew: number,
): readonly [number, number][] {
  const same = (i: number, j: number): boolean =>
    sent[i]!.what === got[j]!.what && got[j]!.at >= sent[i]!.at - skew
  const best = Array.from({ length: sent.length + 1 }, () => new Uint32Array(got.length + 1))
  for (let i = sent.length - 1; i >= 0; i -= 1)
    for (let j = got.length - 1; j >= 0; j -= 1)
      best[i]![j] = Math.max(
        best[i + 1]![j]!,
        best[i]![j + 1]!,
        same(i, j) ? best[i + 1]![j + 1]! + 1 : 0,
      )
  const pairs: [number, number][] = []
  for (let i = 0, j = 0; i < sent.length && j < got.length;)
    if (same(i, j) && best[i]![j] === best[i + 1]![j + 1]! + 1) pairs.push([i++, j++])
    else if (best[i + 1]![j]! >= best[i]![j + 1]!) i += 1
    else j += 1
  return pairs
}

/** Compares what the person did with what the person's application received, then asks the witness. */
export function undisturbed(
  sent: readonly Input[],
  got: readonly Input[],
  witness: Witness,
  limits: Limits,
): Undisturbed {
  inOrder(sent, 'sent')
  inOrder(got, 'received')
  if (!(witness.to > witness.from) || witness.awake > witness.to - witness.from)
    throw new Error('the witness claims more than it can have watched')
  const pairs = matched(sent, got, limits.skew)
  const lost = sent.length - pairs.length
  const extra = got.length - pairs.length
  const delays = pairs.map(([i, j]) => got[j]!.at - sent[i]!.at)
  const slowest = delays.length === 0 ? undefined : Math.max(...delays)
  const all = [...sent, ...got].map(input => input.at)
  const covered =
    sent.length > 0 &&
    witness.from <= Math.min(...all) &&
    witness.to >= Math.max(...all) &&
    witness.awake === witness.to - witness.from
  const seen = lost > 0 || extra > 0 || (slowest ?? 0) > limits.delay || witness.contacts.length > 0
  return { lost, extra, slowest, verdict: seen ? 'disturbed' : covered ? 'undisturbed' : 'unknown' }
}

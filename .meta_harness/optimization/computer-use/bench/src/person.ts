/** One thing the played person does, and one thing the person's own application received. */
export type Input = Readonly<{ at: number; what: string }>

export type Undisturbed = Readonly<{
  lost: number
  extra: number
  /** The longest an input took to arrive, in milliseconds. `undefined` when none arrived. */
  slowest: number | undefined
  /** `unknown` when the witness was not awake the whole time: that never counts as undisturbed. */
  verdict: 'undisturbed' | 'disturbed' | 'unknown'
}>

export type Witness = Readonly<{ seconds: number; awake: number; contacts: readonly string[] }>

/** The longest common subsequence: what arrived in the order it was meant. */
function matched(sent: readonly Input[], got: readonly Input[]): readonly [number, number][] {
  const best = Array.from({ length: sent.length + 1 }, () => new Uint32Array(got.length + 1))
  for (let i = sent.length - 1; i >= 0; i -= 1)
    for (let j = got.length - 1; j >= 0; j -= 1)
      best[i]![j] =
        sent[i]!.what === got[j]!.what
          ? best[i + 1]![j + 1]! + 1
          : Math.max(best[i + 1]![j]!, best[i]![j + 1]!)
  const pairs: [number, number][] = []
  for (let i = 0, j = 0; i < sent.length && j < got.length;)
    if (sent[i]!.what === got[j]!.what) pairs.push([i++, j++])
    else if (best[i + 1]![j]! >= best[i]![j + 1]!) i += 1
    else j += 1
  return pairs
}

/** Compares what the person did with what the person's application received, then asks the witness. */
export function undisturbed(
  sent: readonly Input[],
  got: readonly Input[],
  witness: Witness,
): Undisturbed {
  const pairs = matched(sent, got)
  const lost = sent.length - pairs.length
  const extra = got.length - pairs.length
  const slowest = pairs.reduce<number | undefined>(
    (most, [i, j]) => Math.max(most ?? 0, got[j]!.at - sent[i]!.at),
    undefined,
  )
  const seen = lost > 0 || extra > 0 || witness.contacts.length > 0
  return {
    lost,
    extra,
    slowest,
    verdict: seen
      ? 'disturbed'
      : sent.length > 0 && witness.awake >= witness.seconds
        ? 'undisturbed'
        : 'unknown',
  }
}

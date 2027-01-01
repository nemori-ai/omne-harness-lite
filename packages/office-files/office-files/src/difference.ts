/** `gone`, `new`: it was there, or is there now, and not in the other. `content`, `looks`: what of it is another. `left-behind`: rows or columns moved and it still points where they were. */
export type Difference = Readonly<{
  at: string
  what: string
  how: 'gone' | 'new' | 'content' | 'looks' | 'left-behind'
}>
export type Notice = Readonly<{
  /** `not-calculated`: formulas without a value. `maybe-old`: what they take from changed, they did not. `by-itself`: a value changed and nothing it takes from did. */
  what: 'not-calculated' | 'maybe-old' | 'by-itself' | 'signature-lost' | 'broken-before'
  at: readonly string[]
}>
export type Comparison = Readonly<{
  changed: readonly Difference[]
  /** Values that changed because what they take from did. */
  followed: readonly string[]
  notices: readonly Notice[]
  /** What nobody said would change. */
  beyond: readonly Difference[]
  /** What was written down and is in neither of the files. */
  unknown: readonly string[]
}>

/** Each difference goes where it belongs: to what was meant, or beyond it. */
export function verdicts() {
  const changed: Difference[] = []
  const beyond: Difference[] = []
  return {
    changed,
    beyond,
    put: (isMeant: boolean, difference: Difference): void =>
      void (isMeant ? changed : beyond).push(difference),
  }
}
export type Verdicts = ReturnType<typeof verdicts>

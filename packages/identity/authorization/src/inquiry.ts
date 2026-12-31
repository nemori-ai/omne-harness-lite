/** What is left of asking where nobody looked first, or whoever looked could not decide. */
type Plain<K extends string> = Readonly<{
  onAsk: K
  /** Why no person can be asked, when the publisher says so. The refusal of an ask carries it, also where skipping the ask is bounded by a gate that always asks. */
  denial?: 'nobody-to-ask' | undefined
}>
export type UndecidedPolicy = Plain<'deny' | 'ask-human'>
export type InquiryPolicy =
  | Plain<'deny' | 'ask-human' | 'skip-ask'>
  | Readonly<{ onAsk: 'review'; undecided: UndecidedPolicy }>

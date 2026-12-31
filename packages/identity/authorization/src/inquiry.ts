export type InquiryPolicy = Readonly<{
  onAsk: 'deny' | 'ask-human' | 'skip-ask'
  /** Why no person can be asked, when the publisher says so. The refusal of an ask carries it, also where skipping the ask is bounded by a gate that always asks. */
  denial?: 'nobody-to-ask' | undefined
}>

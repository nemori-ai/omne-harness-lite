import type { ShownState } from '@omne-harness/im-contract'

/** One card as it was put before the person on a platform. Its mark is random, and a button carries nothing else of it. */
export type ShownCard = Readonly<{
  mark: string
  account: string
  /** The card to whoever keeps it, and the draft of it that was shown. */
  card: string
  revision: string
  /** Who it was shown to there. */
  person: string
  /** Without buttons it only says that something waits in the application. */
  buttons: boolean
  state: ShownState
  /** It ended because nobody was bound there any more, not because of the card: bound again, the card is shown anew. */
  isLetGo: boolean
  /** The message it is, once that is known. */
  message: string | null
  text: string
  at: string
}>

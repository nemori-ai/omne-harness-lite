import type { Somebody } from '@omne-harness/im'
import type { ImRead } from '@omne-harness/im-contract'

/** What the application asks of identity for the IM. These three answers are all that comes back: no principal ever does. */
export interface Bindings {
  bind(sent: Somebody & Readonly<{ code: string }>): Promise<'bound' | 'not-bound' | 'unavailable'>
  /** A code that others may have seen binds nobody any more. */
  spoil(code: string): Promise<'spoiled' | 'no-code' | 'unavailable'>
  isOf(tenant: string, who: Somebody): Promise<ImRead<boolean>>
  accountOf(tenant: string, platform: string): Promise<ImRead<string | null>>
}

export type Answer =
  | Readonly<{ kind: 'option'; id: string }>
  | Readonly<{ kind: 'words'; text: string }>
export type WaitingCard = Readonly<{
  card: string
  revision: string
  title: string
  /** All of its words; null where they are not all known, and then it is not answered from here. */
  words: string | null
  options: readonly Readonly<{ id: string; label: string; isMain: boolean }>[]
}>
export type CardEnd = Readonly<{ kind: 'decided'; said: string }> | Readonly<{ kind: 'void' }>
export type Answered =
  | CardEnd
  /** `not-them`: the account is nobody's, or somebody else's, at this moment. */
  | Readonly<{ kind: 'not-them' | 'not-here' | 'unavailable' | 'unknown' }>

/** The cards of a tenant, as the application lends them. Who answers is asked of identity there, at each answer. */
export interface Cards {
  waiting(tenant: string): Promise<ImRead<readonly WaitingCard[]>>
  end(tenant: string, card: string): Promise<ImRead<CardEnd | null>>
  /** The same `press` again is the same answer, and is recalled. */
  answer(
    tenant: string,
    given: Readonly<{
      who: Somebody
      card: string
      revision: string
      answer: Answer
      press: string
    }>,
  ): Promise<Answered>
  watch(tenant: string, changed: () => void): () => void
}

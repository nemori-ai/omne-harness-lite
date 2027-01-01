import type { Somebody } from '@omne-harness/im'
import type { ImRead } from '@omne-harness/im-contract'

/** What the application asks of identity for the IM. These three answers are all that comes back: no principal ever does. */
export interface Bindings {
  bind(sent: Somebody & Readonly<{ code: string }>): Promise<'bound' | 'not-bound' | 'unavailable'>
  isOf(tenant: string, who: Somebody): Promise<ImRead<boolean>>
  accountOf(tenant: string, platform: string): Promise<ImRead<string | null>>
}

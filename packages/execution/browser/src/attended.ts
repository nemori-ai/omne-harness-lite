import type { BrowserIdentity } from '@omne-harness/browser-contract'
import type { Handover } from '@omne-harness/handover'
import type { DriverPage } from './backend.ts'

/** A page a secret was typed into, and when. */
export type Typed = Readonly<{ page: string; at: number }>
type AttendedTab = Readonly<{
  identity: BrowserIdentity
  side: Pick<Handover, 'hold'>
  typed: Typed | undefined
  page: Pick<DriverPage, 'facts'>
}>

const TYPED_MS = 60_000
const now = () =>
  /* wall-clock: operation-timing -- How long ago a secret was typed. */ performance.now()
export const typedOn = (page: string): Typed => ({ page, at: now() })

async function attended({ side: { hold }, typed, page }: AttendedTab): Promise<string | undefined> {
  if (hold.holder === 'person') return (await page.facts()).url
  return typed !== undefined && now() - typed.at < TYPED_MS ? typed.page : undefined
}

/** The pages under the tenant's login state that a person has, or that a secret was just typed into. */
export async function attendedPages(tabs: Iterable<AttendedTab>): Promise<readonly string[]> {
  const shared = [...tabs].filter(tab => tab.identity === 'tenant')
  const pages = await Promise.all(shared.map(tab => attended(tab).catch(() => undefined)))
  return pages.filter(page => page !== undefined)
}

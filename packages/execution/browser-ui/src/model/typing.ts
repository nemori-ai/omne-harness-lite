import type { BrowserInput } from '@omne-harness/browser-protocol'
import { keyed, type LiveKey } from '@omne-harness/ui-kit'

/** What a key says to the page; null for one that is left to the field it is typed in, as an input method needs. */
export const pageKey = (event: LiveKey): BrowserInput | null =>
  event.metaKey && event.key.toLowerCase() === 'r' ? { act: 'reload' } : keyed(event)

const HOST = /^(?:localhost|[\w-]+(?:\.[\w-]+)+)(?::\d+)?(?:[/?#].*)?$/iu
const LOCAL = /^(?:localhost|127\.)/iu
const SEARCH = 'https://www.bing.com/search?q='

/** The address of what a person typed: an address as it is, the name of a site made whole, anything else looked for. */
export function addressOf(typed: string): string {
  const text = typed.trim()
  if (/^https?:\/\//iu.test(text)) return text
  if (HOST.test(text)) return `${LOCAL.test(text) ? 'http' : 'https'}://${text}`
  return SEARCH + encodeURIComponent(text)
}

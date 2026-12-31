import type { FetchedPage, WebAccess } from '@omne-harness/tool-definitions'
import { succeed } from '@omne-harness/operation-result'
import { fetchPage, type WebFetchOptions } from './fetch.ts'
import { isPublicPage, pageWithheld } from './page-service.ts'

export type WebAccessOptions = Readonly<{
  search: WebAccess['search']
  fetch: WebFetchOptions
  /** Asked for a public page that the site withheld; nothing when there is no other way to read it. */
  elsewhere?: (url: string, signal: AbortSignal) => Promise<FetchedPage | undefined>
}>

export function createWebAccess(options: WebAccessOptions): WebAccess {
  const { search, elsewhere } = options
  const fetch: WebAccess['fetch'] = async (input, signal) => {
    const own = await fetchPage(input, options.fetch, signal)
    if (elsewhere === undefined || signal.aborted || !pageWithheld(own) || !isPublicPage(input.url))
      return own
    const read = await elsewhere(input.url, signal)
    return read === undefined ? own : succeed(read)
  }
  return Object.freeze({ search, fetch })
}

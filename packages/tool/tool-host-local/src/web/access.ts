import type { WebAccess } from '@omne-harness/tool-definitions'
import { fetchPage, type WebFetchOptions } from './fetch.ts'

export type WebAccessOptions = Readonly<{
  search: WebAccess['search']
  fetch: WebFetchOptions
}>

export function createWebAccess(options: WebAccessOptions): WebAccess {
  const search = options.search
  const fetch: WebAccess['fetch'] = (input, signal) => fetchPage(input, options.fetch, signal)
  return Object.freeze({ search, fetch })
}

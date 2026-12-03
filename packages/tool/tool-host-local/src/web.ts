export { createWebAccess } from './web/access.ts'
export type { WebAccessOptions } from './web/access.ts'
export { fetchBytes, fetchPage, type FetchedBytes, type WebFetchOptions } from './web/fetch.ts'
export { executeWebSearch, type WebSearchTransportOptions } from './web/search-transport.ts'
export type { WebSearchCodec, WebSearchInput, WebSearchRequest } from './web/search-codec.ts'
export {
  exaSearchCodec,
  exaSearchConfigurationSchema,
  type ExaSearchConfiguration,
} from './web/exa-codec.ts'
export {
  searxngSearchCodec,
  searxngSearchConfigurationSchema,
  type SearxngSearchConfiguration,
} from './web/searxng-codec.ts'

export {
  claimSearchPosition,
  executeBoundWebSearch,
  searchTargetFingerprint,
} from './web/search-position.ts'

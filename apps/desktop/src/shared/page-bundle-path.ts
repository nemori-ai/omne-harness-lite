/** Where the main process asks the server for page bundles: under the bridge, because the login cookie travels only there. */
export const PAGE_BUNDLES = '/bridge/page-bundles'

export const pageBundleFilePath = (version: string, path: string): string =>
  `${PAGE_BUNDLES}/${encodeURIComponent(version)}/${path}`

export type Variables = Readonly<Record<string, string>>

export type SandboxPlaces = Readonly<{
  temporary: string
  /** Shared by the sandboxes of a tenant; null: nothing is kept between two of them. */
  cache: string | null
  /** The service that checks certificates fetches addresses they name, so nothing here may ask it: a file tells instead. */
  trustedCertificates: string
}>

/** Where programs put what they download: their own places in the home cannot be written. */
const cachesIn = (cache: string): Variables => ({
  XDG_CACHE_HOME: cache,
  npm_config_cache: `${cache}/npm`,
  npm_config_devdir: `${cache}/node-gyp`,
  npm_config_store_dir: `${cache}/pnpm`,
  pnpm_config_store_dir: `${cache}/pnpm`,
  YARN_CACHE_FOLDER: `${cache}/yarn`,
  YARN_GLOBAL_FOLDER: `${cache}/yarn-global`,
  BUN_INSTALL_CACHE_DIR: `${cache}/bun`,
  COREPACK_HOME: `${cache}/corepack`,
  PIP_CACHE_DIR: `${cache}/pip`,
  UV_CACHE_DIR: `${cache}/uv`,
  CARGO_HOME: `${cache}/cargo`,
  GOCACHE: `${cache}/go-build`,
  GOMODCACHE: `${cache}/go-mod`,
  GOFLAGS: '-modcacherw',
  GEM_SPEC_CACHE: `${cache}/gem`,
  PLAYWRIGHT_BROWSERS_PATH: `${cache}/playwright`,
  CLANG_MODULE_CACHE_PATH: `${cache}/clang`,
})

/** The whole way out is one port: every spelling a client reads, and what those read that go by none of them. */
const throughDoor = (door: number): Variables => {
  const at = `http://127.0.0.1:${door}`
  const here = 'localhost,127.0.0.1,::1'
  const both = (name: string, value: string) => ({ [name]: value, [name.toLowerCase()]: value })
  return {
    ...both('HTTP_PROXY', at),
    ...both('HTTPS_PROXY', at),
    ...both('ALL_PROXY', at),
    ...both('NO_PROXY', here),
    NODE_USE_ENV_PROXY: '1',
    YARN_HTTP_PROXY: at,
    YARN_HTTPS_PROXY: at,
  }
}

/** Enough patience for a connection that is being looked at, and no long tail of attempts at one that was refused. */
const PATIENCE: Variables = {
  PIP_DEFAULT_TIMEOUT: '60',
  PIP_RETRIES: '1',
  PIP_USE_DEPRECATED: 'legacy-certs',
  UV_HTTP_CONNECT_TIMEOUT: '60',
  UV_HTTP_TIMEOUT: '60',
  UV_HTTP_RETRIES: '1',
  CARGO_HTTP_TIMEOUT: '60',
  CARGO_NET_RETRY: '1',
  npm_config_fetch_retries: '1',
  npm_config_fetch_retry_mintimeout: '1000',
  npm_config_fetch_retry_maxtimeout: '2000',
  pnpm_config_fetch_retries: '1',
  pnpm_config_fetch_retry_mintimeout: '1000',
  pnpm_config_fetch_retry_maxtimeout: '2000',
  YARN_HTTP_RETRY: '1',
  YARN_HTTP_TIMEOUT: '60000',
  GIT_TERMINAL_PROMPT: '0',
}

/** What every program in here needs, whatever was asked for. */
export const enforcedVariables = (
  { temporary, cache }: Omit<SandboxPlaces, 'trustedCertificates'>,
  door: number | null,
): Variables => ({
  TMPDIR: `${temporary}/`,
  TMP: temporary,
  TEMP: temporary,
  TMPPREFIX: `${temporary}/zsh`,
  ...cachesIn(cache ?? `${temporary}/cache`),
  ...(door === null ? {} : throughDoor(door)),
})

export const sandboxVariables = (
  asked: Variables,
  places: SandboxPlaces,
  door: number | null,
): Variables => ({
  ...PATIENCE,
  SSL_CERT_FILE: places.trustedCertificates,
  ...asked,
  ...enforcedVariables(places, door),
})

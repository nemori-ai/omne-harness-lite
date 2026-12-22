import { HOST_LIMITS, type HostProxy } from './host-protocol.ts'

export type BrowserProxyConfig = {
  readonly server: string
  readonly bypass?: string | undefined
  readonly username?: string | undefined
  readonly password?: string | undefined
}

const ALLOWED_PROXY_SCHEME = /^(?:https?|socks(?:4|5)?):$/u
const ALLOWED_RULE_PREFIX = /^(?:https?|socks(?:4|5)?|ftp)$/u
const HOST_PORT = /^(?:\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+):\d{1,5}$/u
const CONTROL_CHAR = /[\r\n\0]/u

type ParsedEndpoint = Readonly<{
  rules: string
  username: string | null
  password: string | null
}>

function credentialsOf(parsed: URL): Pick<ParsedEndpoint, 'username' | 'password'> {
  const username = parsed.username !== '' ? decodeURIComponent(parsed.username) : null
  if (parsed.password !== '') return { username, password: decodeURIComponent(parsed.password) }
  return { username, password: username === null ? null : '' }
}

function parseProxyEndpoint(raw: string): ParsedEndpoint | undefined {
  const hasScheme = raw.includes('://')
  if (!hasScheme && !HOST_PORT.test(raw)) return undefined
  try {
    const parsed = new URL(hasScheme ? raw : `http://${raw}`)
    if (!ALLOWED_PROXY_SCHEME.test(parsed.protocol) || !parsed.host) return undefined
    const rules = hasScheme ? `${parsed.protocol}//${parsed.host}` : parsed.host
    return { rules, ...credentialsOf(parsed) }
  } catch {
    return undefined
  }
}

function parseProxySegment(segment: string): string | undefined {
  const eq = segment.indexOf('=')
  const prefix = eq > 0 ? segment.slice(0, eq).trim().toLowerCase() : null
  if (prefix !== null && !ALLOWED_RULE_PREFIX.test(prefix)) return undefined
  const target = prefix === null ? segment : segment.slice(eq + 1).trim()
  const parsed = parseProxyEndpoint(target)
  if (parsed === undefined || parsed.username !== null) return undefined
  return prefix === null ? parsed.rules : `${prefix}=${parsed.rules}`
}

function parseProxyRules(raw: string): ParsedEndpoint | undefined {
  if (!/[;,=]/u.test(raw)) return parseProxyEndpoint(raw)
  const segments = raw
    .split(/[;,]/u)
    .map(part => part.trim())
    .filter(Boolean)
  if (segments.length === 0) return undefined
  const normalized: string[] = []
  for (const segment of segments) {
    const parsed = parseProxySegment(segment)
    if (parsed === undefined) return undefined
    normalized.push(parsed)
  }
  return { rules: normalized.join(';'), username: null, password: null }
}

const validOptionalField = (value: string | null, limit: number): boolean =>
  value === null || (!CONTROL_CHAR.test(value) && value.length <= limit)

function validProxyFields(proxy: HostProxy): boolean {
  return (
    !CONTROL_CHAR.test(proxy.rules) &&
    proxy.rules.length <= HOST_LIMITS.proxyRules &&
    validOptionalField(proxy.bypass, HOST_LIMITS.proxyBypass) &&
    validOptionalField(proxy.username, HOST_LIMITS.proxyCredential) &&
    validOptionalField(proxy.password, HOST_LIMITS.proxyCredential)
  )
}

function proxyCredentialsOf(config: BrowserProxyConfig, parsed: ParsedEndpoint) {
  const username = config.username ?? parsed.username
  const fallbackPassword = username === null ? null : (parsed.password ?? '')
  return { username, password: config.password ?? fallbackPassword }
}

/** Turns a proxy configuration into the rules and credentials the host receives; nothing unsafe passes through. */
export function normalizeBrowserProxy(config: BrowserProxyConfig): HostProxy | undefined {
  const raw = config.server.trim()
  if (raw === '' || CONTROL_CHAR.test(raw)) return undefined
  const parsed = parseProxyRules(raw)
  if (parsed === undefined) return undefined
  const bypass = config.bypass?.trim() || null
  const proxy: HostProxy = { rules: parsed.rules, bypass, ...proxyCredentialsOf(config, parsed) }
  return validProxyFields(proxy) ? proxy : undefined
}

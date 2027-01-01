import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { UpstreamSetting } from '@omne-harness/egress-proxy'

const run = promisify(execFile)
const HTTP_PORT = 80

function readUrl(text: string | undefined): Omit<UpstreamSetting, 'bypass'> | undefined {
  const url = text === undefined ? null : URL.parse(text)
  // A SOCKS proxy or one with a sign-in is not taken: then connections go straight out.
  if (url === null || url.protocol !== 'http:' || url.username !== '') return undefined
  return { host: url.hostname, port: Number(url.port || HTTP_PORT) }
}

const listed = (text: string | undefined) =>
  (text ?? '')
    .split(',')
    .map(each => each.trim())
    .filter(each => each !== '')

/** What `scutil --proxy` prints: the settings a person made for the whole computer. */
export function systemProxyIn(text: string): UpstreamSetting | undefined {
  const field = (name: string) => new RegExp(`^\\s*${name} : (.+)$`, 'mu').exec(text)?.[1]?.trim()
  for (const kind of ['HTTPS', 'HTTP']) {
    const [host, port] = [field(`${kind}Proxy`), Number(field(`${kind}Port`))]
    if (field(`${kind}Enable`) !== '1' || host === undefined || !(port > 0)) continue
    const exceptions = /ExceptionsList : <array> \{([^}]*)\}/u.exec(text)?.[1] ?? ''
    const bypass = [...exceptions.matchAll(/^\s*\d+ : (.+)$/gmu)].map(([, each]) => each!.trim())
    return { host, port, bypass }
  }
  return undefined
}

/** The proxy this computer itself goes out by: what this process was started with goes before what the system is set to. */
export async function hostProxy(
  env: NodeJS.ProcessEnv,
  platform: NodeJS.Platform,
  signal?: AbortSignal,
): Promise<UpstreamSetting | undefined> {
  const either = (name: string) => env[name.toLowerCase()] || env[name] || undefined
  const named = either('HTTPS_PROXY') ?? either('HTTP_PROXY') ?? either('ALL_PROXY')
  const read = readUrl(named)
  if (read !== undefined) return { ...read, bypass: listed(either('NO_PROXY')) }
  if (named !== undefined || platform !== 'darwin') return undefined
  return run('/usr/sbin/scutil', ['--proxy'], { env: {}, timeout: 5_000, signal }).then(
    ({ stdout }) => systemProxyIn(stdout),
    () => undefined,
  )
}

import { readFileSync } from 'node:fs'
import { z } from 'zod'

const identitySchema = z.object({
  product: z.string().min(1),
  version: z.string().min(1),
  commit: z.string().min(1),
  build: z.string().min(1),
  protocols: z.array(z.string()),
})

export type ServerIdentity = z.infer<typeof identitySchema>

/** The identity file the build wrote beside this build's modules: what this server is. */
export function readServerIdentity(
  file: URL = new URL('../omne-identity.json', import.meta.url),
): ServerIdentity | undefined {
  try {
    const parsed = identitySchema.safeParse(JSON.parse(readFileSync(file, 'utf8')))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

/** `harness-server --version [--json]`: reads the identity file and nothing else; no state directory is touched. */
export function versionCommand(
  argv: readonly string[],
  out: (text: string) => void,
  err: (text: string) => void,
  file?: URL,
): number {
  if (argv.some(arg => arg !== '--json')) {
    err('usage: harness-server --version [--json]')
    return 2
  }
  const identity = readServerIdentity(file)
  if (identity === undefined) {
    err('harness-server: the build identity is missing or invalid')
    return 2
  }
  out(argv.includes('--json') ? JSON.stringify(identity) : identity.version)
  return 0
}

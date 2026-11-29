import { parseArgs } from 'node:util'
import { signPageBundle } from './page-bundle.ts'

const KEY = 'PAGE_BUNDLE_PRIVATE_KEY'

/** node src/sign-page-bundle.ts --page --out --version --note --publisher --time --commit; the key only from the environment. */
export async function main(argv: readonly string[], env: NodeJS.ProcessEnv): Promise<string> {
  const { values } = parseArgs({
    args: [...argv],
    options: Object.fromEntries(
      ['page', 'out', 'version', 'note', 'publisher', 'time', 'commit'].map(name => [
        name,
        { type: 'string' },
      ]),
    ) as Record<string, { type: 'string' }>,
    strict: true,
  })
  const given = (name: string): string => {
    const value = values[name]
    if (typeof value !== 'string' || value === '') throw new Error(`--${name} is required`)
    return value
  }
  const privateKey = env[KEY]
  if (privateKey === undefined || privateKey === '') throw new Error(`${KEY} is not set`)
  const signed = await signPageBundle({
    page: given('page'),
    out: given('out'),
    version: given('version'),
    release: {
      note: given('note'),
      publisher: given('publisher'),
      time: given('time'),
      commit: given('commit'),
    },
    privateKey,
  })
  return `${JSON.stringify(signed)}\n`
}

if (import.meta.main)
  main(process.argv.slice(2), process.env).then(
    out => void process.stdout.write(out),
    (failure: unknown) => {
      process.stderr.write(
        `sign-page-bundle: ${failure instanceof Error ? failure.message : String(failure)}\n`,
      )
      process.exitCode = 1
    },
  )

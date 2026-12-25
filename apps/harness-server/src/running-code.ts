import { builtCode } from './built-code.ts'

export const BUNDLE_DIRECTORY = 'bundle'
export const BUNDLE_RECORD = 'bundle.json'
/** What a command of this package runs, by its name in the bundle: the module that holds it, from the built folder. */
export const BUNDLE_ENTRIES = { serve: 'main.js', lab: 'lab/cli.js', eval: 'eval/cli.js' } as const

const FROM_SOURCE = import.meta.url.endsWith('.ts')
const DIST = new URL('./', import.meta.url)

/** The address of what a command runs: the bundle of this build, or the module itself where there is no current one. */
export function codeOf(
  entry: keyof typeof BUNDLE_ENTRIES,
  dist: URL = DIST,
  warn: (line: string) => void = line => void process.stderr.write(line),
): string {
  if (FROM_SOURCE) return new URL(BUNDLE_ENTRIES[entry].replace(/js$/u, 'ts'), dist).href
  const built = builtCode(new URL(BUNDLE_RECORD, dist))
  if (built.kind === 'built') return new URL(`${BUNDLE_DIRECTORY}/${entry}.js`, dist).href
  if (built.kind === 'stale')
    warn(
      `harness-server: loading its code file by file: ${built.file} changed after the build of harness-server\n`,
    )
  return new URL(BUNDLE_ENTRIES[entry], dist).href
}

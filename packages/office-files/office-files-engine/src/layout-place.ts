import { existsSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { homedir } from 'node:os'
import { dirname, join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const SANDBOX = '/usr/bin/sandbox-exec'
const KIT = '@deepseek-ai/libreoffice-kit'

/** The folder all installed packages are under, as the disk has it. */
function packagesRoot(): string {
  const entry = realpathSync(createRequire(import.meta.url).resolve(KIT))
  const mark = `${sep}node_modules${sep}`
  return entry.slice(0, entry.indexOf(mark) + mark.length - 1)
}

const quoted = (path: string) => `"${path.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`

/** No network, no writing but in its own folder, and nothing of the person's but the fonts. */
export function rulesFor(own: readonly string[]): string {
  const home = realpathSync(homedir())
  const node = dirname(dirname(realpathSync(process.execPath)))
  const code = dirname(dirname(realpathSync(fileURLToPath(import.meta.url))))
  const under = (paths: readonly string[]) =>
    paths.map(path => `(subpath ${quoted(path)})`).join(' ')
  const read = [join(home, 'Library', 'Fonts'), node, code, packagesRoot(), ...own]
  return [
    '(version 1)',
    '(allow default)',
    '(deny network*)',
    '(deny file-write*)',
    `(allow file-write* (subpath "/dev") ${under(own)})`,
    `(deny file-read-data (subpath ${quoted(home)}))`,
    `(allow file-read-data ${under(read)})`,
  ].join('\n')
}

type Command = readonly [string, ...string[]]

/** How a program is started so that it reaches neither the network nor the person's files; nothing where the system has no way. */
export function confined(
  command: Command,
  own: readonly string[],
  system: NodeJS.Platform = process.platform,
): Command | undefined {
  return system === 'darwin' && existsSync(SANDBOX)
    ? [SANDBOX, '-p', rulesFor(own), ...command]
    : undefined
}

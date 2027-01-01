import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** What the system keeps, in the temporary directory of the user, of where the developer tools are. */
export const foundIn = (temporary: string): string => join(temporary, 'xcrun_db')
const NAMES = ['git', 'python3', 'make', 'cc', 'c++', 'clang']

/** `/usr/bin/git` and its like look for themselves at every start, for seconds, where no earlier find is kept.
 *  Found once outside, they are found in every sandbox. Without developer tools nothing is asked, or the system offers to install them. */
export async function findTools(signal?: AbortSignal): Promise<void> {
  const options = { env: { HOME: homedir() }, timeout: 60_000, signal }
  try {
    await run('/usr/bin/xcode-select', ['-p'], options)
    for (const name of NAMES) await run('/usr/bin/xcrun', ['--find', name], options)
  } catch {
    // Not there, or not told: a sandbox then looks for itself.
  }
}

/** For the launcher: a copy for the sandbox alone, so what is written to it reaches no other. */
export const givenFound = (from: string, into: string): readonly string[] => [
  '-c',
  foundIn(from),
  '-i',
  foundIn(into),
]

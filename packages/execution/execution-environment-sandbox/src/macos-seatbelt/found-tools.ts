import { execFile } from 'node:child_process'
import { constants, copyFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)

/** What the system keeps, in the temporary directory of the user, of where the developer tools are. */
const FOUND = 'xcrun_db'
const NAMES = ['git', 'python3', 'make', 'cc', 'c++', 'clang']

/** `/usr/bin/git` and its like look for themselves at every start, for seconds, where no earlier find is kept.
 *  Found once outside, they are found in every sandbox. Without developer tools nothing is asked, or the system offers to install them. */
export async function findTools(): Promise<void> {
  const options = { env: { HOME: homedir() }, timeout: 60_000 }
  try {
    await run('/usr/bin/xcode-select', ['-p'], options)
    for (const name of NAMES) await run('/usr/bin/xcrun', ['--find', name], options)
  } catch {
    // Not there, or not told: a sandbox then looks for itself.
  }
}

/** A copy, so what a sandbox writes in its own reaches no other. */
export async function givenFound(from: string, into: string): Promise<void> {
  await copyFile(join(from, FOUND), join(into, FOUND), constants.COPYFILE_FICLONE).catch(
    () => undefined,
  )
}

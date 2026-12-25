/** Takes a turn, says so, and never lets go of it. */
import { hold } from '../../src/macos-files/held-directory.ts'
import { takeTurns } from '../../src/macos-files/name-turns.ts'

const parent = await hold(process.argv[2] ?? '', { followLast: true })
const turns = await takeTurns([{ parent, tag: 'all' }], 10_000)
process.stdout.write(turns === undefined ? 'none\n' : 'taken\n')
setInterval(() => undefined, 1_000)

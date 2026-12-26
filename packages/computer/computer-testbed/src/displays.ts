import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { DISPLAYS } from './outside.ts'

/** What the system puts up by itself while no display is on; it goes as soon as another comes. */
const NO_DISPLAY = 0x756e6b6e
export type Display = Readonly<{
  id: number
  vendor: number
  main: boolean
  own: number | null
  at: readonly [x: number, y: number, width: number, height: number]
}>

/** Displays that no wire goes to, in place of those of a person. Two of one number are one display to the system, so whoever
 * has some beside another names where its numbers begin. */
export function personsDisplays(first = 0x7000) {
  const holds = spawn(DISPLAYS, [String(first)], { stdio: ['pipe', 'pipe', 'inherit'] })
  const over = new Promise(done => holds.once('exit', done))
  const told = createInterface({ input: holds.stdout })[Symbol.asyncIterator]()
  const asked = async (line: string) => {
    holds.stdin.write(`${line}\n`)
    return JSON.parse(String((await told.next()).value)) as readonly Display[]
  }
  return {
    look: () => asked('look'),
    add: (size: string) => asked(`add ${size.replace('x', ' ')}`),
    /** By the order they came in, from 1 on. */
    drop: (which: number) => asked(`drop ${String(which)}`),
    back: (which: number) => asked(`back ${String(which)}`),
    async end() {
      holds.stdin.end()
      await over
    },
  }
}
/** Whether a person could look at none of them. */
export const isNone = (all: readonly Display[]) => all.every(({ vendor }) => vendor === NO_DISPLAY)

import { existsSync } from 'node:fs'
import type { DesktopGuard } from '@omne-harness/computer'
import type { Helper } from './helper.ts'

const WAIT_MS = 5_000
const AGAIN_MS = 10_000

/** The menu of the helper as the holder sees it. `box`: where the helper keeps the locks nobody else has yet. */
export function helperGuard(helper: Helper, box: string): DesktopGuard {
  const locks = new Set<string>()
  let use: Parameters<DesktopGuard['shows']>[0] = { windows: 0, apps: [], runs: [] }
  const keep = () => helper.keep(use.windows > 0 || locks.size > 0)
  const say = async (what: string, input: object) => {
    await helper.ask(what, input, WAIT_MS)
  }
  // One that is not there has nothing to show it in: it is told when it comes.
  const show = () => {
    if (helper.here) say('shows', use).catch(() => undefined)
  }
  let cameBack = Number.NEGATIVE_INFINITY
  // What was on the screen of the agents is before the person now, until the next helper takes it away.
  const back = async () => {
    const now = /* wall-clock: operation-timing -- How long ago it came back. */ performance.now()
    const isLeft = !helper.tidiedUpItself && existsSync(`${box}.stage`)
    if (!isLeft || now - cameBack < AGAIN_MS) return
    cameBack = now
    await helper.begin()
    await say('readiness', {})
  }
  const added = (names: readonly string[]) => {
    for (const lock of names) locks.add(lock)
    keep()
  }
  return {
    listen(heard) {
      helper.listen(event => {
        if (event.kind === 'here') {
          added(event.boxed)
          if (use.windows > 0) show()
        }
        if (event.kind === 'pressed') added([event.lock])
        if (event.kind === 'lost') back().catch(() => undefined)
        heard(event)
      })
    },
    boxed: async () => existsSync(box),
    start: () => helper.begin(),
    async mark(lock) {
      added([lock])
      await say('mark', { lock })
    },
    unbox: lock => say('unbox', { lock }),
    async clear(lock) {
      await say('clear', { lock })
      locks.delete(lock)
      keep()
    },
    shows(next) {
      if (JSON.stringify(next) === JSON.stringify(use)) return
      use = next
      keep()
      show()
    },
  }
}

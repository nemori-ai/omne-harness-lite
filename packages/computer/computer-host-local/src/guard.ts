import { existsSync } from 'node:fs'
import type { DesktopGuard } from '@omne-harness/computer'
import type { Helper } from './helper.ts'

const WAIT_MS = 5_000

/** The menu of the helper as the holder sees it. `box`: where the helper keeps the locks nobody else has yet. */
export function helperGuard(helper: Helper, box: string): DesktopGuard {
  const locks = new Set<string>()
  let use: Parameters<DesktopGuard['shows']>[0] = { windows: 0, apps: [] }
  const keep = () => helper.keep(use.windows > 0 || locks.size > 0)
  const say = async (what: string, input: object) => {
    await helper.ask(what, input, WAIT_MS)
  }
  // One that is not there has nothing to show it in: it is told when it comes.
  const show = () => {
    if (helper.here) say('shows', use).catch(() => undefined)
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
    async present(window) {
      const { answer } = await helper.ask('present', { window }, WAIT_MS)
      const came = (answer as { came?: unknown } | null)?.came
      return came === 'shown' || came === 'gone' ? came : 'not-shown'
    },
    shows(next) {
      if (JSON.stringify(next) === JSON.stringify(use)) return
      use = next
      keep()
      show()
    },
  }
}

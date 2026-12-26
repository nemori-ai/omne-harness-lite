import type { DesktopLive } from '@omne-harness/computer'
import type { Helper } from './helper.ts'

const BEGIN_MS = 10_000
const BRIEF_MS = 5_000

/** The pictures of windows by way of the helper; with it goes every window that was watched. */
export function helperLive(helper: Helper): DesktopLive {
  let watched = new Set<string>()
  return {
    listen(heard) {
      helper.whenSeen(seen => {
        if (seen === 'lost') {
          const lost = watched
          watched = new Set()
          for (const window of lost) heard(window, { kind: 'over' })
        } else if (seen.event === 'over') heard(seen.window, { kind: 'over' })
        else {
          const { number, codec, width, height, past, bytes } = seen
          heard(seen.window, {
            kind: 'picture',
            picture: { number, codec, width, height, past, bytes },
          })
        }
      })
    },
    async watch(window, pixels) {
      watched.add(window)
      const { answer } = await helper.ask('watch', { window, pixels }, BEGIN_MS)
      if (answer === null) return 'comes'
      return answer === 'withheld' ? answer : 'gone'
    },
    async unwatch(window) {
      if (watched.delete(window)) await helper.ask('unwatch', { window }, BRIEF_MS)
    },
    seen(window, number) {
      if (watched.has(window))
        helper.ask('seen', { window, number }, BRIEF_MS).catch(() => undefined)
    },
  }
}

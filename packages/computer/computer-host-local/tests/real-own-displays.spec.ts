/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: agents go on working while the displays of the person come and
// go, or something of theirs fills one. The displays are such as no wire goes to.
import { setTimeout as sleep } from 'node:timers/promises'
import { isNone, personsDisplays } from '@omne-harness/computer-testbed/displays'
import { MAY_ADD_A_SCREEN } from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import { works } from './busy.ts'
import { A_MOMENT_MS, longestInFront } from './own.ts'

type Displays = ReturnType<typeof personsDisplays>

const having = async (sizes: readonly string[], work: (displays: Displays) => Promise<void>) => {
  const displays = personsDisplays(0x7100)
  try {
    for (const size of sizes) await displays.add(size)
    await work(displays)
  } finally {
    await displays.end()
  }
}

/** The system takes down those of a trial one after another, for a second or two after who held them is gone. */
const noneIsOn = async (displays: Displays) => {
  for (let looks = 0; looks < 40; looks += 1) {
    if (isNone(await displays.look())) return true
    await sleep(250)
  }
  return false
}

/** Whether the last step of a round that came to nothing was told to have done something all the same. */
const endsWellBySaying = (one: unknown) => {
  const { ends, steps } = one as { ends?: readonly string[]; steps?: readonly { end: string }[] }
  return (ends?.at(-1) ?? steps?.at(-1)?.end) === 'done'
}

/** What is carried while the last display goes may leave a page still for good: its window hears nothing more, and says so. */
const WITHOUT_DRAGS = { drags: false }

it(
  'goes on beside three displays while one of them goes and comes back',
  { skip: !MAY_ADD_A_SCREEN, timeout: 200_000 },
  async () => {
    await having(['2560x1440', '1920x1080', '1440x900'], async displays => {
      const { seen, wrong } = await works(async () => {
        await displays.drop(2)
        await sleep(6_000)
        await displays.back(2)
        await sleep(6_000)
      })
      // What is put down just as a display goes may come to nothing, and says so.
      expect(wrong.length).toBeLessThanOrEqual(1)
      expect(wrong.filter(endsWellBySaying)).toEqual([])
      expect(seen.windowsMoved).toBe(0)
      expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
    })
  },
)

it(
  'goes on while the only display of the person goes and comes back, and their windows are theirs again',
  { skip: !MAY_ADD_A_SCREEN, timeout: 200_000 },
  async () => {
    await having([], async displays => {
      expect(await noneIsOn(displays), 'a display is on here, and this cannot be tried').toBe(true)
      await displays.add('2560x1440')
      const { seen, wrong } = await works(async () => {
        process.stdout.write(`gone ${JSON.stringify(await displays.drop(1))}\n`)
        await sleep(8_000)
        process.stdout.write(`then ${JSON.stringify(await displays.look())}\n`)
        process.stdout.write(`back ${JSON.stringify(await displays.back(1))}\n`)
        await sleep(6_000)
        process.stdout.write(`last ${JSON.stringify(await displays.look())}\n`)
      }, WITHOUT_DRAGS)
      // What was under way when it went may have come to nothing, and says so.
      expect(wrong.length).toBeLessThanOrEqual(3)
      expect(JSON.stringify(wrong)).not.toContain('"end":"done"')
      expect(wrong.filter(endsWellBySaying)).toEqual([])
      expect(seen.windowsMoved).toBe(0)
    })
  },
)

it(
  'leaves a person where they are who goes from a desktop to one that a window of theirs fills',
  { skip: !MAY_ADD_A_SCREEN, timeout: 200_000 },
  async () => {
    await having(['2560x1440'], async () => {
      const { seen, person, wrong } = await works(() => sleep(20_000), {
        typist: true,
        isFull: true,
      })
      expect(wrong).toEqual([])
      expect(person).toMatchObject({ lost: 0, copied: 0, why: 'told' })
      expect(person!.desktops).toBeGreaterThan(1)
      expect(person!.typed).toBeGreaterThan(50)
      // The one window there was before them is the one that they made larger and smaller again.
      expect(seen.displaysMoved).toEqual([])
      expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
    })
  },
)

// Agents that go on working while something happens to the person, each at something that can be read back.
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { trialLog } from '@omne-harness/computer-testbed/outside'
import { expect } from 'vitest'
import {
  CALCULATOR,
  CARRIES_FOR_AGENTS,
  comesTo,
  comesToHold,
  ONLY_BY_HAND,
  pointing,
  trials,
} from './own.ts'

const APPS = ['TextEdit', 'Calculator', 'Trial Boxes', 'TrialShell']

/** What became of a paper that was not kept in time: when it was after all, what is in it, and what its window says. */
async function laterOn(
  file: string,
  text: string,
  from: number,
  read: (what: 'structure') => Promise<string>,
) {
  const says = async () =>
    (await read('structure')).split('\n').slice(0, 3).join(' | ').slice(0, 300)
  const window = await says().catch(String)
  let isKept = false
  for (let tries = 0; tries < 6 && !isKept; tries += 1) isKept = await comesToHold(file, text)
  const keptAfterMs = isKept ? Math.round(performance.now() - from) : null
  return { keptAfterMs, holds: readFileSync(file, 'utf8').slice(0, 40), window }
}

/** Four agents write, count, choose from menus and point and drag in a page until `during` is over. `wrong`: what did not come
 * to what was meant. */
export async function works(
  during: () => Promise<unknown>,
  { drags = true, ...how }: Parameters<typeof trials>[2] & { drags?: boolean } = {},
) {
  const place = realpathSync(mkdtempSync(join(tmpdir(), 'own-displays-')))
  let isOver = false
  const wrong: unknown[] = []
  let [done, putOff] = [0, 0]
  const right = (isRight: boolean, what: unknown) => {
    if (isRight) done += 1
    else wrong.push(what)
  }
  const { came, seen, person } = await trials(
    APPS,
    async ({ desktop, agent, noted, isBack }) => {
      const over = () => isOver || isBack()
      const writes = async () => {
        const file = join(place, 'paper.txt')
        writeFileSync(file, 'old\n')
        const { ref, act, read } = await agent('text', 'TextEdit', file)
        for (let nth = 0; !over(); nth += 1) {
          const [text, on] = [`第 ${String(nth)} 遍\n`, await ref(/text area .*?ref=(\S+)/u)]
          const { steps } = await act(
            { do: 'fill', on, text, where: 'all', finish: 'stay' },
            { do: 'press', key: 's', held: ['cmd'] },
          )
          const from = performance.now()
          if (await comesToHold(file, text)) done += 1
          else wrong.push({ nth, steps, ...(await laterOn(file, text, from, read)) })
        }
      }
      const counts = async () => {
        const { clear, times, equals } = CALCULATOR
        const { press, read } = await agent('sum', 'Calculator')
        for (let nth = 0; !over(); nth += 1) {
          const ends: string[] = []
          // Cleared once for the number, and once for what came before it.
          for (const name of [clear, clear, '7', times, '6', equals]) {
            // Not known any more, or not found in a look that was cut short: nothing was pressed, and it is looked for again.
            for (let left = 10; ; left -= 1) {
              const [step] = (await press(name)).steps
              ends.push(step!.end === 'refused' ? step!.why : step!.end)
              if (ends.at(-1) !== 'stale' || left === 0) break
            }
          }
          const shows = await read('text')
          right(shows.includes('42'), { nth, ends, shows: shows.slice(0, 200) })
        }
      }
      const picks = async () => {
        const { ref, act } = await agent('boxes', 'Trial Boxes')
        for (let nth = 0; !over(); nth += 1) {
          const [on, name] = [
            await ref(/pop up button "Few" .*?ref=(\S+)/u),
            nth % 2 === 0 ? 'Two' : 'Three',
          ]
          const { steps } = await act({ do: 'menu', on, path: [name] })
          await sleep(200)
          if (steps[0]?.end === 'refused' && steps[0].why === 'one-at-a-time') putOff += 1
          else
            right(
              /value="?(\w+)/u.exec((await ref(/pop up button "Few" ([^\n]*)/u)) ?? '')?.[1] ===
                name,
              { nth, steps },
            )
        }
      }
      const points = async () => {
        const log = trialLog('shell')
        log.forget()
        const { hover, click, drag, part } = await pointing(
          desktop,
          await agent('shell', 'Trial Shell'),
          'shell',
          log,
        )
        for (let nth = 0; !over(); nth += 1) {
          const before = log.lines().length
          const ends = [await hover(() => part('row')), await click(() => part('keep'))]
          if (drags)
            ends.push(
              await drag(
                () => part('card'),
                () => part('shelf'),
              ),
            )
          // Beside somebody who writes on and on nothing is dragged, and the step says so.
          const isPutOff = ends.at(-1) === 'refused: one-at-a-time'
          if (isPutOff) putOff += 1
          const isCarried = drags && !isPutOff && ends.at(-1) !== ONLY_BY_HAND
          const wanted = ['keep', ...(isCarried ? ['dropped card'] : [])]
          const came = () => log.lines().slice(before)
          const isDone = await comesTo(() => wanted.every(line => came().includes(line)))
          await sleep(500)
          right(isDone && (CARRIES_FOR_AGENTS || !isCarried), {
            nth,
            ends,
            came: came().slice(-4),
          })
        }
      }
      const all = [
        noted('text', writes),
        noted('sum', counts),
        noted('boxes', picks),
        noted('shell', points),
      ]
      await sleep(6_000)
      await during()
      await sleep(4_000)
      isOver = true
      await Promise.all(all)
    },
    how,
  )
  process.stdout.write(`${JSON.stringify({ done, putOff, wrong })}\n`)
  expect(came).toEqual({ text: undefined, sum: undefined, boxes: undefined, shell: undefined })
  expect(done).toBeGreaterThan(10)
  expect(seen.shown).toEqual([])
  return { seen, person, wrong, done, putOff }
}

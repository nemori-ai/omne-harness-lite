/** @module-tag slow */
// Slow, and only by `pnpm run own-screen` in computer-testbed: agents rest their own pointers over what shows something only
// then, in applications that nobody sees, all the while somebody writes in a window of their own.
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { MAY_ADD_A_SCREEN, trialLog } from '@omne-harness/computer-testbed/outside'
import { expect, it } from 'vitest'
import { A_MOMENT_MS, comesTo, longestInFront, pointing, trials, UNSEEN } from './own.ts'

const ROUNDS = 4
/** As long as a model may take to think of the next step. */
const THINKS_MS = 2_500

it(
  'shows what is there only under a pointer, and presses it, and the person writes on meanwhile',
  { skip: !MAY_ADD_A_SCREEN, timeout: 200_000 },
  async () => {
    const [boxesLog, shellLog] = [trialLog('boxes'), trialLog('shell')]
    for (const log of [boxesLog, shellLog]) log.forget()
    const paper = join(realpathSync(mkdtempSync(join(tmpdir(), 'own-hover-'))), 'paper.txt')
    writeFileSync(paper, 'plain words')
    const apps = ['Trial Boxes', 'TrialShell', 'TextEdit']
    const { came, seen, person } = await trials(
      apps,
      async ({ desktop, agent, noted }) => {
        /** Over a line, seen by whoever reads the window, and then the button that came is pressed by its place. */
        const works = async (scope: string, app: string, line: string, button: string) => {
          const log = trialLog(scope as 'boxes' | 'shell')
          const own = await agent(scope, app)
          const { hover, click, part } = await pointing(desktop, own, scope, log)
          const ends = new Set<string>()
          let isThere = 0
          for (let round = 0; round < ROUNDS; round += 1) {
            ends.add(await hover(part(line)))
            await sleep(round === 0 ? THINKS_MS : 300)
            const tells = async () => /button "(?:Archive|Keep)"/u.test(await own.read('structure'))
            if (await comesTo(tells)) isThere += 1
            ends.add(await click(part(button)))
            await hover([60, 60])
            await sleep(200)
          }
          const pressed = log.lines().filter(each => each === button.toLowerCase()).length
          return { ends: [...ends].sort(), isThere, pressed }
        }
        const text = async () => {
          const own = await agent('text', 'TextEdit', paper)
          const { shot, hover } = await pointing(desktop, own, 'text')
          /** Several, for the caret comes and goes. */
          const looks = async () => {
            const all = new Set<string>()
            for (let nth = 0; nth < 8; nth += 1) {
              all.add(Buffer.from((await shot()).bytes).toString('base64'))
              await sleep(130)
            }
            return all
          }
          const plain = await looks()
          await hover([20, 16])
          await sleep(300)
          const over = await looks()
          await hover([200, 200])
          await sleep(500)
          const after = await looks()
          return {
            isOver: ![...over].some(one => plain.has(one)),
            isPlain: [...after].some(one => plain.has(one)),
          }
        }
        await Promise.all([
          noted('boxes', () => works('boxes', 'Trial Boxes', 'Line', 'Archive')),
          noted('shell', () => works('shell', 'Trial Shell', 'row', 'keep')),
          noted('text', text),
        ])
      },
      { typist: true },
    )
    process.stdout.write(
      `${JSON.stringify({ boxes: boxesLog.lines(), shell: shellLog.lines(), person })}\n`,
    )
    const all = { isThere: ROUNDS, pressed: ROUNDS }
    expect(came).toMatchObject({
      boxes: all,
      shell: all,
      text: { isOver: true, isPlain: true },
    })
    expect(person).toMatchObject({ lost: 0, copied: 0, why: 'told' })
    expect(person!.typed).toBeGreaterThan(100)
    expect(seen).toMatchObject(UNSEEN)
    expect(longestInFront(seen)).toBeLessThan(A_MOMENT_MS)
  },
)

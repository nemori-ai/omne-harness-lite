// @module-tag slow
// Whoever draws the copies reads them again on a frame alone: whatever makes the answer another one has to bring one.
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { cliOk, plan, plannedModel } from '../../support/planned-model.ts'
import { savedClients, tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, pollUntil } from '../../support/release-tree.ts'
import { dispatcherIn, newBase, registered, report, shopIn, write } from './lines.ts'

const RESTS_MS = 1_500
const STEPS = 12

/** The same walk for the same seed. */
function walking(seed: number) {
  let state = seed
  return <T>(among: readonly T[]): T => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) >>> 0
    return among[(state >>> 16) % among.length]!
  }
}

it.each([7])(
  'each time the answer about the copies is another one a frame came, whatever was done: walk %i',
  { timeout: 480_000 },
  async seed => {
    const root = shopIn(newBase(), { 'a.txt': 'a\n' })
    await onReleaseTree({ script: plannedModel, permission: 'bypass-permissions' }, async tree => {
      const shop = await registered(tree, root)
      const { begun } = await dispatcherIn(tree, shop)
      const client = savedClients(tree.port, tree.home).workspace
      const at = { tenant: tenantOf(savedTenant(tree.home)), workspace: shop.workspace }
      const list = async () => {
        const answer = await client['list-copies'](at)
        if (answer.outcome !== 'succeeded') throw new Error(JSON.stringify(answer))
        return answer.body.copies
      }
      // Reads on each frame and at no other time, as a page does.
      let shown = ''
      const stop = new AbortController()
      const heard = client.observe['observe-copies'](at, { signal: stop.signal })
      const watching = (async () => {
        for (;;) {
          if ((await heard.next()).done === true) return
          shown = JSON.stringify(await list())
        }
      })().catch(() => undefined)
      const answers = new Set<string>()
      const atRest = () =>
        pollUntil(
          'the copies to be at rest',
          async () => {
            const before = JSON.stringify(await list())
            await new Promise(resolve => setTimeout(resolve, RESTS_MS))
            const now = JSON.stringify(await list())
            return before === now ? now : null
          },
          now => now !== null,
        )

      const pick = walking(seed)
      const sessions: string[] = []
      for (let step = 0; step < STEPS; step += 1) {
        const own = (await list()).filter(each => each.kind === 'own')
        const copy = own.length === 0 ? null : pick(own)
        const landed = copy !== null && 'landed' in copy.stage ? (copy.stage.landed ?? null) : null
        const of = { ...at, copy: copy?.copy ?? '', operation: `walk-${String(step)}` }
        const acts: Readonly<Record<string, () => Promise<unknown>>> = {
          begin: async () => {
            const name = `line-${String(step)}`
            const files = [[write(`${name}.txt`, name)], [report('done')]]
            sessions.push((await begun(name, files)).session)
          },
          ...(sessions.length > 0 && {
            'send to': () => {
              const next = plan([write(`more-${String(step)}.txt`, 'more')])
              return cliOk(tree, ['send-input', '--session', pick(sessions), '--text', next])
            },
          }),
          ...(sessions.length > 1 && {
            archive: () => cliOk(tree, ['archive-session', '--session', pick(sessions)]),
          }),
          ...(copy !== null && {
            discard: () => client['discard-copy'](of),
            'bring back': () => client['bring-back-copy'](of),
          }),
          ...(landed !== null && {
            move: () => {
              const which = { ...at, landing: landed.landing, operation: `walk-${String(step)}` }
              return client[landed.isOut ? 'redo-landing' : 'undo-landing'](which)
            },
          }),
        }
        const did = step === 0 ? 'begin' : pick(Object.keys(acts))
        await acts[did]!().catch(() => undefined)
        const now = (await atRest())!
        answers.add(now)
        // Without a frame it is never read again, however long one waits.
        for (let waits = 0; waits < 60 && shown !== now; waits += 1)
          await new Promise(resolve => setTimeout(resolve, 200))
        expect({ after: did, shown }).toEqual({ after: did, shown: now })
      }
      stop.abort()
      await watching
      expect(answers.size).toBeGreaterThan(4)
    })
  },
)

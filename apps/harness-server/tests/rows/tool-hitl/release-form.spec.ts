// @module-tag slow
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { decodeFormSecretRef } from '@omne-harness/human-intervention'
import { readSecretReference } from '@omne-harness/tool-contract'
import {
  historyOf,
  onReleaseTreeRuns,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  unsettledExecutions,
} from '../../support/release-tree.ts'
import { storedTexts } from '../../support/stored-texts.ts'
import { savedTenant, testVaultPath } from '../../r9/support.ts'

const SHOP = { kind: 'browser-origin', origin: 'https://shop.example.com' } as const

const INPUT = 'start: sign in to the shop'
const SECRET = 'release-form-secret-9c41'
const FORM = JSON.stringify({
  command: 'form',
  params: {
    title: 'Sign in to the shop',
    description: 'The order needs your account at the shop.',
    fields: [
      { name: 'account', label: 'Account', required: true },
      { name: 'password', label: 'Password', secret: true },
    ],
    destination: 'https://shop.example.com',
  },
})
// What the model asks once it has the receipt: the Run waits on it, so the work of the form card goes on.
const HOLD = JSON.stringify({
  command: 'ask',
  params: {
    questions: [
      {
        title: 'Place the order now?',
        description: 'The shop is signed in.',
        options: [
          { label: 'Yes', description: 'Place it.' },
          { label: 'No', description: 'Leave the basket.' },
        ],
      },
    ],
  },
})

describe('a form card on the release tree', () => {
  it(
    'takes a secret value into the custody and nowhere else, gives it by its reference while the Run goes on, and drops it when the Run ends',
    { timeout: 480_000 },
    async () => {
      const requests: string[] = []
      const script = toolCallsByRequest(body => {
        requests.push(body)
        const last = (JSON.parse(body) as { messages?: { role: string }[] }).messages?.at(-1)
        if (last?.role === 'tool') return [{ id: 'call_hold', tool: 'Ask', arguments: HOLD }]
        return last?.role === 'user' && body.includes(INPUT)
          ? [{ id: 'call_form', tool: 'Ask', arguments: FORM }]
          : []
      })
      const output: string[] = []
      const exits = await onReleaseTreeRuns({ script, permission: 'auto_permission' }, [
        async world => {
          const vault = testVaultPath(world.storageRoot)
          const session = await world.startSession(INPUT)
          const [item] = await pollUntil(
            'the form card',
            () => world.cards({ sessionRef: session }),
            cards => cards.length === 1,
          )
          if (item === undefined) throw new Error('no form card')
          expect(item.card.question).toMatchObject({
            kind: 'form',
            title: 'Sign in to the shop',
            fields: [
              { name: 'account', kind: 'text', required: true, secret: false },
              { name: 'password', kind: 'text', required: false, secret: true },
            ],
            destination: SHOP,
            remember: false,
          })
          expect(item.origin).toMatchObject({ kind: 'tool', sessionRef: session })

          const sent = await world.cli(
            [
              'submit-form',
              '--request',
              item.card.ref.request.requestId,
              '--card',
              item.card.ref.cardId,
              '--revision',
              item.card.revision,
              '--field',
              'account=ada',
              '--secret',
              'password',
              '--reply-id',
              'reply-form',
            ],
            SECRET,
          )
          expect(sent.status, sent.stderr).toBe(0)
          expect(`${sent.stdout}\n${sent.stderr}`).not.toContain(SECRET)
          const shown = await world.cli([
            'read-card',
            '--request',
            item.card.ref.request.requestId,
            '--card',
            item.card.ref.cardId,
          ])
          expect(shown.status, shown.stderr).toBe(0)
          expect(shown.stdout).toContain('Sign in to the shop')
          expect(shown.stdout).not.toContain(SECRET)
          expect(JSON.stringify(await world.cards({ sessionRef: session }))).not.toContain(SECRET)

          const receipt = await pollUntil(
            'the receipt of the form',
            async () => toolResults(await historyOf(world, session)).join('\n'),
            text => text.includes('secret-ref:'),
          )
          expect(receipt).toContain('ada')
          const token = /secret-ref:human-intervention:[A-Za-z0-9_-]+/u.exec(receipt)?.[0] ?? ''
          const ref = decodeFormSecretRef(readSecretReference(token)?.body ?? '')
          if (ref === undefined) throw new Error('the receipt carries no secret reference')
          expect(ref).toMatchObject({ card: item.card.ref, field: 'password' })

          expect(readFileSync(vault, 'utf8')).toContain(SECRET)
          const at = await world.hitl.host?.tenant(savedTenant(world.home))
          if (at?.kind !== 'ready') throw new Error('no HITL application')
          const { forms } = at.tenant
          const { principal } = world.registrar()
          expect(
            await forms.takeFormSecret(principal, { ref, sessionRef: session, destination: SHOP }),
          ).toEqual({
            kind: 'secret',
            text: SECRET,
          })
          expect(
            await forms.takeFormSecret(principal, {
              ref,
              sessionRef: 'ses_ffffffffffffffff',
              destination: SHOP,
            }),
          ).toEqual({ kind: 'refused', reason: 'other-session' })

          const entries = await historyOf(world, session)
          const run = String(entries.find(entry => entry.kind === 'run.started')?.payload['run'])
          const cancelled = await world.cli([
            'cancel-run',
            '--session',
            session,
            '--run',
            run,
            '--urgency',
            'force',
          ])
          expect(cancelled.status, cancelled.stdout).toBe(0)
          await pollUntil(
            'the Run to end',
            () => historyOf(world, session),
            now => now.some(entry => entry.kind === 'run.terminal'),
          )
          await pollUntil(
            'the value to leave the custody with nothing else done',
            () => readFileSync(vault, 'utf8'),
            text => !text.includes(SECRET),
          )
          expect(
            await forms.takeFormSecret(principal, { ref, sessionRef: session, destination: SHOP }),
          ).toEqual({
            kind: 'refused',
            reason: 'work-ended',
          })
          expect(JSON.stringify(await historyOf(world, session))).not.toContain(SECRET)
          const diagnostics = await pollUntil(
            'the cancelled execution to end',
            async () =>
              (await world.cli(['read-session-diagnostics', '--session', session])).stdout,
            text => text.includes('reason: no-failure cancelled'),
          )
          expect(diagnostics).not.toContain(SECRET)
          await pollUntil(
            'the cancelled execution to settle',
            () => unsettledExecutions(world.storageRoot, session),
            open => open === 0,
          )
          output.push(...world.serverOutput())
        },
        async world => {
          expect(storedTexts(world.storageRoot).filter(text => text.includes(SECRET))).toEqual([])
          expect(readFileSync(testVaultPath(world.storageRoot), 'utf8')).not.toContain(SECRET)
          output.push(...world.serverOutput())
        },
      ])
      expect(exits).toEqual([0, 0])
      expect(requests.some(body => body.includes(INPUT))).toBe(true)
      expect(requests.filter(body => body.includes(SECRET))).toEqual([])
      expect(output.filter(line => line.includes(SECRET))).toEqual([])
    },
  )
})

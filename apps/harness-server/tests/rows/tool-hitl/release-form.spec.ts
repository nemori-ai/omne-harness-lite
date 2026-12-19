// @module-tag slow
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { decodeFormSecretRef, type PoolItem } from '@omne-harness/human-intervention'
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

  const SHIP = 'start: ship the order'
  const AGAIN = 'start: ship another order'
  const ADDRESS = JSON.stringify({
    command: 'form',
    params: {
      title: 'Shipping address',
      description: 'The order ships to it.',
      fields: [
        { name: 'who', label: 'Name' },
        { name: 'city', label: 'City' },
      ],
      remember: true,
    },
  })
  it(
    'remembers what the person ticks, fills it in the next form without a card, and asks again once the tenant clears it',
    { timeout: 480_000 },
    async () => {
      const script = toolCallsByRequest(body => {
        const messages = (JSON.parse(body) as { messages?: { role: string }[] }).messages ?? []
        const results = messages.filter(message => message.role === 'tool').length
        const form = (id: string) => [{ id, tool: 'Ask', arguments: ADDRESS }]
        if (body.includes(AGAIN)) return results === 0 ? form('call_again') : []
        if (!body.includes(SHIP)) return []
        return results === 0 ? form('call_first') : results === 1 ? form('call_second') : []
      })
      const exits = await onReleaseTreeRuns({ script, permission: 'auto_permission' }, [
        async world => {
          const submit = async (item: PoolItem, fields: readonly string[], remember: boolean) => {
            const sent = await world.cli([
              'submit-form',
              '--request',
              item.card.ref.request.requestId,
              '--card',
              item.card.ref.cardId,
              '--revision',
              item.card.revision,
              ...fields.flatMap(field => ['--field', field]),
              ...(remember ? ['--remember'] : []),
              '--reply-id',
              `reply-${item.card.ref.request.requestId}`,
            ])
            expect(sent.status, sent.stderr).toBe(0)
          }
          const firstCard = async (session: string) => {
            const [item] = await pollUntil(
              'the address form',
              () => world.cards({ sessionRef: session }),
              cards => cards.length === 1,
            )
            if (item === undefined) throw new Error('no address form')
            return item
          }
          const ship = await world.startSession(SHIP)
          const asked = await firstCard(ship)
          expect(asked.card.question).toMatchObject({
            kind: 'form',
            fields: [{ name: 'who' }, { name: 'city' }],
            remember: true,
          })
          await submit(asked, ['who=Ada', 'city=Paris'], true)
          const settled = await pollUntil(
            'the second form to complete or to show a card',
            async () => ({
              receipts: toolResults(await historyOf(world, ship)),
              cards: (await world.cards({ sessionRef: ship })).map(item => item.card.question),
            }),
            now => now.receipts.length === 2 || now.cards.length > 0,
          )
          expect(settled.cards).toEqual([])
          const [first, second] = settled.receipts
          expect(first).toContain('Remembered for later forms that offer to remember: who, city.')
          expect(second).toContain('who (Name): "Ada" (remembered)')
          expect(second).toContain('city (City): "Paris" (remembered)')

          const shown = await world.cli([
            'setting',
            'show',
            'tool:Ask',
            'rememberedAnswers',
            '--json',
          ])
          expect(shown.status, shown.stderr).toBe(0)
          expect(shown.stdout).toContain('Paris')
          const cleared = await world.cli(['setting', 'unset', 'tool:Ask', 'rememberedAnswers'])
          expect(cleared.status, cleared.stderr).toBe(0)

          const again = await world.startSession(AGAIN)
          const reasked = await firstCard(again)
          expect(reasked.card.question).toMatchObject({
            fields: [{ name: 'who' }, { name: 'city' }],
          })
          await submit(reasked, ['who=Bob', 'city=Rome'], false)
          const receipt = await pollUntil(
            'the receipt of the form asked again',
            async () => toolResults(await historyOf(world, again)).join('\n'),
            text => text.includes('Bob'),
          )
          expect(receipt).not.toContain('(remembered)')
          expect(receipt).not.toContain('Remembered for later forms')
        },
      ])
      expect(exits).toEqual([0])
    },
  )
})

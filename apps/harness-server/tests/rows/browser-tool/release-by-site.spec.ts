// @module-tag slow
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { describe, expect, it } from 'vitest'
import { faceOf } from '../../governance/tenant-settings-support.ts'
import { loginAccess } from '../../model/public-stream-support.ts'
import { BROWSER_HOST, browsable, serveTestSite } from '../../support/lab-browser.ts'
import {
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import {
  answerCard,
  endedRuns,
  pendingCard,
  setGate,
} from '../authorization/release-flow-support.ts'

const BROWSER = { kind: 'asset', category: 'tool', name: 'Browser' } as const
const GO = /act on (http:\/\/127[.]0[.]0[.]1:[0-9]+) as ([a-z]+)/u
const tabIn = (asked: Asked) =>
  /tab=([0-9a-z]+[.][0-9]+[.][0-9]+)/u.exec(asked.transcript)?.[1] ?? ''
const REFUSED =
  'The tool call did not run: the person did not allow it this time. Do not make it again unless they ask: say what you wanted it for, or take another way.'

/** The agent opens the form of the site the message names and fills in the name it gives. */
const acting = toolCallsByRequest(asked => {
  const go = GO.exec(asked.transcript)
  if (go === null) return []
  const [, site = '', name = ''] = go
  const results = asked.by('tool').length
  const call = (id: string, command: string, params: object) => [
    { id, tool: 'Browser', arguments: JSON.stringify({ command, params }) },
  ]
  if (results === 0) return call('call_open', 'open', { url: `${site}/form` })
  if (results === 1)
    return call('call_act', 'act', {
      tab: tabIn(asked),
      steps: [{ do: 'fill', on: { role: 'textbox', name: 'Name' }, text: name }],
    })
  return []
})

const BOTH = /act on both (http:\/\/127[.]0[.]0[.]1:[0-9]+) (http:\/\/127[.]0[.]0[.]1:[0-9]+)/u
/** The agent opens a form on each of two sites and fills both in from one program. */
const inOneProgram = toolCallsByRequest(asked => {
  const sites = BOTH.exec(asked.transcript)?.slice(1) ?? []
  const results = asked.by('tool').length
  const site = sites[results]
  if (site !== undefined) {
    const params = { url: `${site}/form` }
    const id = `call_open_${String(results)}`
    return [{ id, tool: 'Browser', arguments: JSON.stringify({ command: 'open', params }) }]
  }
  if (sites.length === 0 || results > sites.length) return []
  const found = asked.transcript.matchAll(/open tab=([0-9a-z]+[.][0-9]+[.][0-9]+)/gu)
  const tabs = [...new Set([...found].map(([, tab]) => tab))]
  const code = `
    const steps = [{ do: 'fill', on: { role: 'textbox', name: 'Name' }, text: 'both' }]
    const did = []
    for (const tab of ${JSON.stringify(tabs)}) did.push((await Browser.act({ tab, steps })).done)
    return { did, opens: typeof Browser.open }`
  const call = { command: 'execute', intent: 'Fill in both forms.', code }
  return [{ id: 'call_both', tool: 'Code', arguments: JSON.stringify(call) }]
})

const EVER = ['pending', 'decided', 'invalidated']
const FAULTY = /act badly, then well, on (http:\/\/127[.]0[.]0[.]1:[0-9]+)/u
const FAULTY_STEPS = [{ do: 'press', key: 'Tab' }, { do: 'wave' }]
/** The agent writes a step that is none, then leaves the tab out, and then does it right. */
const mending = toolCallsByRequest(asked => {
  const site = FAULTY.exec(asked.transcript)?.[1]
  if (site === undefined) return []
  const tab = tabIn(asked)
  const steps = [{ do: 'fill', on: { role: 'textbox', name: 'Name' }, text: 'mended' }]
  const calls: readonly (readonly [string, object])[] = [
    ['Browser', { command: 'open', params: { url: `${site}/form` } }],
    ['Browser', { command: 'act', params: { tab, steps: FAULTY_STEPS } }],
    ['Browser', { command: 'act', params: { steps } }],
    ['Browser', { command: 'act', params: { tab, steps } }],
  ]
  const next = calls[asked.by('tool').length]
  if (next === undefined) return []
  const id = `call_${String(asked.by('tool').length)}`
  return [{ id, tool: next[0], arguments: JSON.stringify(next[1]) }]
})

/** The tenant's own value of the act gate of Browser. */
async function actGate(tree: ReleaseTree) {
  const { principal, tenant } = await loginAccess(tree)
  const item = { principal, tenant, owner: BROWSER, item: 'act' }
  const read = await faceOf(tree).describe(item)
  if (read.kind !== 'described' || read.item.kind !== 'permission')
    throw new Error(JSON.stringify(read))
  return { item, view: read.item }
}

describe('always releasing Browser for one site on the release tree', () => {
  it(
    'asks once on a site, then not again there; another site still asks; withdrawn, the site asks again',
    { tags: ['slow'], timeout: 600_000 },
    async ({ skip }) => {
      skip(!browsable, 'the browser host is packaged on macOS only')
      const [a, b] = [await serveTestSite(), await serveTestSite()]
      try {
        const options = { script: acting, permission: 'auto_permission', hostBrowser: BROWSER_HOST }
        const exitCode = await onReleaseTree(options, async tree => {
          await setGate(tree, BROWSER, 'network', 'auto', 'op-network')
          const round = async (site: string, name: string, answer: string | null) => {
            const session = await tree.startSession(`act on ${site} as ${name}`)
            if (answer !== null) {
              const card = await pendingCard(tree, session, `act on ${name}`)
              expect(card.question).toMatchObject({
                kind: 'release',
                gateTitle: '在页面上动作',
                boundTarget: site,
                detail: {
                  state: 'given',
                  rows: [
                    { label: '网站', value: site },
                    { label: '步骤', value: [`在 textbox "Name" 里填 "${name}"`] },
                  ],
                },
              })
              await answerCard(tree, card, ['--option', answer], `reply-${name}`)
            }
            const results = toolResults(await endedRuns(tree, session, 1))
            expect(await tree.cards({ sessionRef: session, states: ['pending'] })).toEqual([])
            return { session, results }
          }

          const first = await round(a.origin, 'first', 'allow-always')
          expect(first.results[1]).toMatch(/^done Browser act tab=\S+ steps=1\n/u)
          expect((await actGate(tree)).view).toMatchObject({
            targets: [{ target: a.origin, pick: 'auto' }],
            effective: { kind: 'value', value: 'ask' },
          })

          const again = await round(a.origin, 'again', null)
          expect(again.results[1]).toMatch(/^done Browser act tab=\S+ steps=1\n/u)
          expect(await tree.cards({ sessionRef: again.session })).toEqual([])

          const other = await round(b.origin, 'other', 'deny-once')
          expect(other.results[1]).toBe(REFUSED)

          const { item, view } = await actGate(tree)
          const target = view.targets[0]?.target ?? ''
          const withdrawn = await faceOf(tree).clear({
            ...item,
            operation: 'op-withdraw',
            expectedRevision: view.revision,
            target,
          })
          expect(withdrawn).toMatchObject({ kind: 'written' })
          const after = await round(a.origin, 'after', 'deny-once')
          expect(after.results[1]).toBe(REFUSED)
        })
        expect(exitCode).toBe(0)
      } finally {
        await Promise.all([a.close(), b.close()])
      }
    },
  )

  it(
    'asks nobody about steps that are none: the agent reads what is wrong, and a card comes for the act it mends; where acting is prohibited, that is what it reads',
    { tags: ['slow'], timeout: 600_000 },
    async ({ skip }) => {
      skip(!browsable, 'the browser host is packaged on macOS only')
      const site = await serveTestSite()
      try {
        const options = {
          script: mending,
          permission: 'auto_permission',
          hostBrowser: BROWSER_HOST,
        }
        const exitCode = await onReleaseTree(options, async tree => {
          await setGate(tree, BROWSER, 'network', 'auto', 'op-network')
          const session = await tree.startSession(`act badly, then well, on ${site.origin}`)
          const card = await pendingCard(tree, session, 'the act that is well written')
          expect(card.question).toMatchObject({
            detail: { rows: [{}, { value: ['在 textbox "Name" 里填 "mended"'] }] },
          })
          await answerCard(tree, card, ['--option', 'allow-once'], 'reply-mended')
          const [, unknownStep, noTab, mended] = toolResults(await endedRuns(tree, session, 1))
          expect(unknownStep).toMatch(
            /^Browser act did not run: one thing to correct\. steps: step 2: do is one of click, hover/u,
          )
          expect(noTab).toMatch(
            /^Browser act did not run: one thing to correct\. tab: it is missing/u,
          )
          expect(mended).toMatch(/^done Browser act tab=\S+ steps=1\n/u)
          expect(await tree.cards({ sessionRef: session, states: EVER })).toHaveLength(1)

          await setGate(tree, BROWSER, 'act', 'deny', 'op-act')
          const closed = await tree.startSession(`act badly, then well, on ${site.origin}`)
          const refused = toolResults(await endedRuns(tree, closed, 1)).slice(1)
          for (const text of refused) expect(text).not.toContain('to correct')
          expect(new Set(refused).size).toBe(1)
          expect(await tree.cards({ sessionRef: closed, states: EVER })).toEqual([])
        })
        expect(exitCode).toBe(0)
      } finally {
        await site.close()
      }
    },
  )

  it(
    'asks for each site a program acts on, does the steps on every tab, and gives a program nothing else',
    { tags: ['slow'], timeout: 600_000 },
    async ({ skip }) => {
      skip(!browsable, 'the browser host is packaged on macOS only')
      const sites = [await serveTestSite(), await serveTestSite()]
      try {
        const options = {
          script: inOneProgram,
          permission: 'auto_permission',
          hostBrowser: BROWSER_HOST,
        }
        const exitCode = await onReleaseTree(options, async tree => {
          await setGate(tree, BROWSER, 'network', 'auto', 'op-network')
          const origins = sites.map(({ origin }) => origin)
          const session = await tree.startSession(`act on both ${origins.join(' ')}`)
          for (const [at, origin] of origins.entries()) {
            const card = await pendingCard(tree, session, `the program on ${origin}`)
            expect(card.question).toMatchObject({ gateTitle: '在页面上动作', boundTarget: origin })
            await answerCard(tree, card, ['--option', 'allow-once'], `reply-${String(at)}`)
            await pollUntil(
              'the answered card to leave',
              () => tree.cards({ sessionRef: session, states: ['pending'] }),
              cards => cards.every(each => each.card.ref.cardId !== card.ref.cardId),
            )
          }
          const results = toolResults(await endedRuns(tree, session, 1))
          expect(results[2]).toContain('"did":[true,true]')
          expect(results[2]).toContain('"opens":"undefined"')
        })
        expect(exitCode).toBe(0)
      } finally {
        await Promise.all(sites.map(site => site.close()))
      }
    },
  )
})

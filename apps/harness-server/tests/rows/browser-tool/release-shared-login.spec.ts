// @module-tag slow
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { describe, expect, it } from 'vitest'
import { BROWSER_HOST, browsable, browserApi, serveTestSite } from '../../support/lab-browser.ts'
import {
  onReleaseTreeRuns,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { endedRuns, setGate } from '../authorization/release-flow-support.ts'

const BROWSER = { kind: 'asset', category: 'tool', name: 'Browser' } as const
const VISIT = /visit (http:\/\/127[.]0[.]0[.]1:[0-9]+\/cookie[^\s"\\]*)/u

const tabIn = (asked: Asked) =>
  /tab=([0-9a-z]+[.][0-9]+[.][0-9]+)/u.exec(asked.transcript)?.[1] ?? ''

/** The agent opens the address the message names and reads the text of the page. */
const visiting = toolCallsByRequest(asked => {
  const url = VISIT.exec(asked.transcript)?.[1]
  if (url === undefined) return []
  const results = asked.by('tool').length
  const call = (id: string, command: string, params: object) => [
    { id, tool: 'Browser', arguments: JSON.stringify({ command, params }) },
  ]
  if (results === 0) return call('call_open', 'open', { url })
  if (results === 1) return call('call_read', 'read', { tab: tabIn(asked), what: 'text' })
  return []
})

/** What a new session sees on the page the message names. */
async function visit(tree: ReleaseTree, url: string) {
  const session = await tree.startSession(`visit ${url}`)
  const [opened = '', read = ''] = toolResults(await endedRuns(tree, session, 1))
  expect(opened).toMatch(/^done Browser open /u)
  expect(read).toMatch(/^done Browser read /u)
  return /cookie:(\S*)/u.exec(read)?.[1] ?? 'no cookie line'
}

describe('the login state the sessions of a tenant share, on the release tree', () => {
  it(
    'keeps sessions apart by default; shared, a later session has the state another left, after the service restarts too',
    { tags: ['slow'], timeout: 600_000 },
    async ({ skip }) => {
      skip(!browsable, 'the browser host is packaged on macOS only')
      const site = await serveTestSite()
      try {
        const options = {
          script: visiting,
          permission: 'auto_permission',
          hostBrowser: BROWSER_HOST,
        }
        const exits = await onReleaseTreeRuns(options, [
          async tree => {
            await setGate(tree, BROWSER, 'network', 'auto', 'op-network')
            await visit(tree, `${site.origin}/cookie?set=1`)
            expect(await visit(tree, `${site.origin}/cookie`)).toBe('')
            const shared = await tree.cli([
              'setting',
              'set',
              'tool:Browser',
              'sharedLogin',
              '--value',
              'true',
            ])
            expect(shared.status, `${shared.stdout}\n${shared.stderr}`).toBe(0)
            await visit(tree, `${site.origin}/cookie?set=2`)
            expect(await visit(tree, `${site.origin}/cookie`)).toBe('mark=2')
          },
          async tree => {
            expect(await browserApi(tree, 'list-sites', {})).toMatchObject({
              outcome: 'succeeded',
              body: { sites: [{ site: '127.0.0.1', how: 'other' }] },
            })
            expect(await visit(tree, `${site.origin}/cookie`)).toBe('mark=2')
          },
        ])
        expect(exits).toEqual([0, 0])
      } finally {
        await site.close()
      }
    },
  )
})

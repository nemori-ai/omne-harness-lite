// @module-tag slow
import { describe, expect, it } from 'vitest'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { decisionOf, type AskedDecision } from '../../support/decisions-script.ts'
import { BROWSER_HOST, browsable, inOneRound, serveTestSite } from '../../support/lab-browser.ts'
import { onReleaseTree, toolCallsByRequest, toolResults } from '../../support/release-tree.ts'

const QUERY = 'persist profile changes'
const TAB = /tab=([0-9a-z]+[.][0-9]+[.][0-9]+)/u

/** The agent opens the form, then finds by words no element name has; the decision model picks Save. */
function script(site: string, asked: AskedDecision[]): GatewayScript {
  const agent = toolCallsByRequest(asked => {
    if (!asked.mentions('call-open')) {
      const open = { command: 'open', params: { url: `${site}/form` } }
      return [{ id: 'call-open', tool: 'Browser', arguments: JSON.stringify(open) }]
    }
    const tab = TAB.exec(asked.transcript)?.[1]
    if (asked.mentions('call-find') || tab === undefined) return []
    const find = { command: 'find', params: { tab, query: QUERY } }
    return [{ id: 'call-find', tool: 'Browser', arguments: JSON.stringify(find) }]
  })
  return async request => {
    const ask = decisionOf(request)
    if (ask === null) return agent(request)
    asked.push(ask)
    const { candidates } = ask.state as { candidates: { id: string; name: string }[] }
    const save = candidates.find(candidate => candidate.name === 'Save')?.id ?? 'none'
    const answers = { best: { type: 'choice', choice: save, probabilities: { [save]: 0.9 } } }
    const usage = { input_tokens: 90, output_tokens: 2, cost: 0.0002 }
    const body = JSON.stringify({ model: ask.model, provider: 'Typesafe', answers, usage })
    return { status: 200, contentType: 'application/json', body }
  }
}

describe('the semantic rerank of the browser on the release tree', () => {
  it(
    'is a decision call through Model, made as the work of the session whose tab it is, and its cost is that session’s',
    { tags: ['slow'], timeout: 480_000 },
    async ({ skip }) => {
      skip(!browsable, 'the browser host is packaged on macOS only')
      const site = await serveTestSite()
      try {
        const asked: AskedDecision[] = []
        const options = {
          script: script(site.origin, asked),
          permission: 'bypass-permissions',
          hostBrowser: BROWSER_HOST,
        }
        const exitCode = await onReleaseTree(options, async tree => {
          const { session, entries } = await inOneRound(tree, 'find the button that saves')
          const [, found] = toolResults(entries)
          expect(found).toMatch(/button "Save"/u)
          expect(asked).toHaveLength(1)
          expect(asked[0]?.model).toBe('typesafe/jev-1.14')
          expect(asked[0]?.state).toMatchObject({ query: QUERY })

          const since = new Date(Date.now() - 3_600_000).toISOString()
          const before = new Date(Date.now() + 60_000).toISOString()
          const range = ['--since', since, '--before', before, '--session', session]
          const records: any[] = []
          let after: string | null = null
          do {
            const page = await tree.cli([
              'list-usage-records',
              ...range,
              ...(after === null ? [] : ['--after', after]),
            ])
            expect(page.status, page.stderr).toBe(0)
            const { body } = JSON.parse(page.stdout) as {
              body: { entries: any[]; next: string | null }
            }
            records.push(...body.entries)
            after = body.next
          } while (after !== null)
          const reranks = records.filter(each => each.consumer.purpose === 'rerank')
          expect(reranks).toHaveLength(1)
          expect(reranks[0]).toMatchObject({
            consumer: { owner: '@omne-harness/browser-decisions', work: session },
            outcome: 'completed',
          })
        })
        expect(exitCode).toBe(0)
      } finally {
        await site.close()
      }
    },
  )
})

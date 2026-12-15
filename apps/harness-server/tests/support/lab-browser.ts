import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { browserTestPage } from '@omne-harness/execution-environment-contract/testing'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { GatewayScript } from '../../src/lab/model-gateway/gateway.ts'
import { parseModelScript, scriptedAnswer } from '../../src/lab/model-gateway/script.ts'
import { stableOf } from './lab-placement.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  unsettledExecutions,
  type Entry,
  type ReleaseTree,
} from './release-tree.ts'

/** The packaged host program of this checkout, the one the browser of the lab runs in. */
export const BROWSER_HOST = fileURLToPath(
  new URL(
    `../../../agent-browser/out/${process.arch === 'arm64' ? 'mac-arm64' : 'mac'}/Omne Agent Browser.app/Contents/MacOS/Omne Agent Browser`,
    import.meta.url,
  ),
)

export const browsable = process.platform === 'darwin' && existsSync(BROWSER_HOST)

/** The pages of the browser test site, served on this machine only. */
export async function serveTestSite() {
  const server = createServer((request, response) => {
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(browserTestPage(new URL(request.url ?? '/', 'http://site').pathname))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}

export const BROWSE = '去测试站填资料 diff'
export const BROWSE_STEPS = 4
const TAB = 'tab=([0-9a-z]+[.][0-9]+[.][0-9]+)'
const step = (after: string, id: string, command: string, params: object) => ({
  when: { has: [BROWSE, after], lacks: [id] },
  captures: { tab: TAB },
  call: [{ id, tool: 'Browser', arguments: { command, params: { tab: '{{tab}}', ...params } } }],
})

/** The agent opens the form of the test site, fills and saves it in one act, reads the page back and takes a picture. */
export const browseScript = (site: string) => ({
  steps: [
    {
      when: { has: [BROWSE], lacks: ['call_lab_open'] },
      call: [
        {
          id: 'call_lab_open',
          tool: 'Browser',
          arguments: { command: 'open', params: { url: `${site}/form` } },
        },
      ],
    },
    step('call_lab_open', 'call_lab_act', 'act', {
      steps: [
        { do: 'fill', on: { role: 'textbox', name: 'Name' }, text: 'Ada' },
        { do: 'click', on: { role: 'button', name: 'Save' } },
      ],
    }),
    step('call_lab_act', 'call_lab_read', 'read', { what: 'text' }),
    step('call_lab_read', 'call_lab_shot', 'shot', {}),
    { when: { has: [BROWSE, 'call_lab_shot'] }, say: '填好了。' },
  ],
})

/** The calls of Browser and their receipts the model was given, as a client reads them: without where they stand in the history, the instance a tab names, the numbers a browser gives its nodes, the size of a picture or how a later call read it. */
export const browsedEntries = (history: string): string[] =>
  history
    .split(/\n(?=#)/u)
    .map(entry => entry.replace(/^#\d+ /u, '').trimEnd())
    .filter(entry => /^message[.](assistant|tool): /u.test(entry) && entry.includes('Browser'))
    .map(entry =>
      entry
        .replace(/\b[0-9a-f]{16}([.][0-9]+[.][0-9]+)/gu, '<browser>$1')
        .replace(/~\d+~\d+/gu, '~<document>~<node>')
        .replace(/\[image image\/png [0-9.]+ [KM]?B\]/gu, '[image image/png]')
        .replace(/ · model read: \w+/gu, ''),
    )

const count = (entries: readonly Entry[], kind: string): number =>
  entries.filter(entry => entry.kind === kind).length

/** Each step is a round of its own, cancelled once its result is in: on the release tree a round
 * does not ask the model again after a tool result (#2299). The script answers each round by the history. */
export async function inRoundsOfOneStep(tree: ReleaseTree, words: string, steps: number) {
  const session = await tree.startSession(words)
  for (let step = 1; ; step += 1) {
    const entries = await pollUntil(
      `the result of step ${String(step)}`,
      () => historyOf(tree, session),
      found => count(found, 'message.tool') >= step,
    )
    const run = String(entries.findLast(entry => entry.kind === 'run.started')?.payload['run'])
    const cancel = ['cancel-run', '--session', session, '--run', run, '--urgency', 'force']
    const cancelled = await tree.cli(cancel)
    if (cancelled.status !== 0) throw new Error(`cancel-run failed: ${cancelled.stdout}`)
    const ended = await pollUntil(
      `round ${String(step)} to end`,
      () => historyOf(tree, session),
      found => count(found, 'run.terminal') >= step,
    )
    await pollUntil(
      `round ${String(step)} to settle`,
      () => unsettledExecutions(tree.storageRoot, session),
      open => open === 0,
    )
    if (step === steps) return { session, entries: ended }
    const sent = await tree.cli(['send-input', '--session', session, '--text', '接着做'])
    if (sent.status !== 0) throw new Error(`send-input failed: ${sent.stdout}`)
  }
}

/** The same browsing on the release tree, one process: what its client reads, as `stableOf` gives it. */
export async function browsedOnTheReleaseTree(site: string): Promise<unknown> {
  const script = parseModelScript(JSON.stringify(browseScript(site)))
  let seen: unknown
  const options = {
    script: (request: Parameters<GatewayScript>[0]) => scriptedAnswer(script, request),
    permission: 'bypass-permissions',
    hostBrowser: BROWSER_HOST,
  }
  await onReleaseTree(options, async tree => {
    const { session } = await inRoundsOfOneStep(tree, BROWSE, BROWSE_STEPS)
    const history = (await tree.cli(['read-history', '--session', session])).stdout
    const tenant = tenantCodec.encode(tree.registrar().tenant)
    if (!tenant.ok) throw new Error('the tenant of the release tree does not encode')
    seen = stableOf(
      { tenant: tenant.value, first: session, second: session },
      browsedEntries(history),
    )
  })
  return seen
}

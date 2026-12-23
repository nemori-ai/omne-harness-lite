import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { fileURLToPath } from 'node:url'
import { browserTestPage } from '@omne-harness/browser-contract/testing'
import { browserProtocol } from '@omne-harness/browser-protocol'
import { tenantCodec } from '@omne-harness/legal-identity'
import { revisionOf } from '@omne-harness/public-contract'
import type { GatewayScript } from '../../src/lab/model-gateway/gateway.ts'
import { parseModelScript, scriptedAnswer } from '../../src/lab/model-gateway/script.ts'
import { savedLoginProof, savedTenant } from '../r9/support.ts'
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

/** The pages of the browser test site, served on this machine only. `/cookie` shows the cookie it was sent and sets `mark` to its `set`. */
export async function serveTestSite() {
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://site')
    if (url.pathname === '/cookie') {
      const mark = url.searchParams.get('set')
      response.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        ...(mark === null ? {} : { 'set-cookie': `mark=${mark}; Max-Age=3600` }),
      })
      response.end(
        `<!doctype html><title>Cookie</title><p>cookie:${request.headers.cookie ?? ''}</p>`,
      )
      return
    }
    response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
    response.end(browserTestPage(url.pathname))
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  return {
    origin: `http://127.0.0.1:${String(port)}`,
    close: () => new Promise<void>(resolve => server.close(() => resolve())),
  }
}

export type BrowserReply = Readonly<{ status: number; outcome: string; body: Record<string, any> }>

/** One call of `browser/v1/<operation>` as the tenant the release tree logged in for. */
export async function browserApi(
  tree: Pick<ReleaseTree, 'port' | 'home'>,
  operation: string,
  body: Record<string, unknown>,
): Promise<BrowserReply> {
  const response = await fetch(
    `http://127.0.0.1:${String(tree.port)}/api/browser/v1/${operation}`,
    {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${savedLoginProof(tree.home)}`,
        'omne-message-id': `m-${operation}-${String(Date.now())}`,
        'omne-contract-revision': String(revisionOf(browserProtocol)),
      },
      body: JSON.stringify({ tenant: savedTenant(tree.home), ...body }),
    },
  )
  const json = JSON.parse(await response.text()) as { outcome: string; body?: Record<string, any> }
  return { status: response.status, outcome: json.outcome, body: json.body ?? {} }
}

export const BROWSE = '去测试站填资料 diff'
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

export const HAND_OFF = '把人机校验交给人 handoff'
const handOffCall = (id: string, command: string, params: object) => [
  { id, tool: 'Browser', arguments: { command, params } },
]

/** The agent opens the check page, hands its tab to the person and reads the page once it is back. A request carries the
 *  rounds before it, so these steps go before the ones of other rounds, and a tab is the last one the history names. */
export const handOffSteps = (site: string) => [
  {
    when: { has: [HAND_OFF], lacks: ['call_hand_open'] },
    call: handOffCall('call_hand_open', 'open', { url: `${site}/check` }),
  },
  {
    when: { has: [HAND_OFF, 'call_hand_open'], lacks: ['call_hand_off'] },
    captures: { tab: TAB },
    call: handOffCall('call_hand_off', 'handoff', { tab: '{{tab}}', reason: 'a check for humans' }),
  },
  {
    when: { has: [HAND_OFF, 'call_hand_off'], lacks: ['call_hand_read'] },
    captures: { tab: TAB },
    call: handOffCall('call_hand_read', 'read', { tab: '{{tab}}', what: 'text' }),
  },
  { when: { has: [HAND_OFF, 'call_hand_read'] }, say: '接着做完了。' },
]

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

/** The first round of a new session, to its end and with every execution of it settled. */
export async function inOneRound(
  tree: ReleaseTree,
  words: string,
): Promise<Readonly<{ session: string; entries: readonly Entry[] }>> {
  const session = await tree.startSession(words)
  const entries = await pollUntil(
    'the round to end',
    () => historyOf(tree, session),
    found => found.some(entry => entry.kind === 'run.terminal'),
  )
  await pollUntil(
    'the round to settle',
    () => unsettledExecutions(tree.storageRoot, session),
    open => open === 0,
  )
  return { session, entries }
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
    const { session } = await inOneRound(tree, BROWSE)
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

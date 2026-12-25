// @module-tag slow
import { describe, expect, it } from 'vitest'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import {
  BROWSER_HOST,
  browsable,
  browserApi,
  inOneRound,
  serveTestSite,
} from '../../support/lab-browser.ts'
import { sessionRef, tenantOf } from '../../support/protocol-clients.ts'
import {
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolCallsThenText,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { call, DISPATCHED } from '../dispatch/release-support.ts'

/** One observation of the browser, opened as the login of the tree: its type, and its frames until `enough` of them. */
async function observed(
  { port, home }: Pick<ReleaseTree, 'port' | 'home'>,
  observation: 'observe-browser' | 'observe-tab',
  open: Record<string, unknown>,
  enough: (frames: readonly Frame[]) => boolean,
): Promise<Readonly<{ type: string | null; frames: readonly Frame[] }>> {
  const controller = new AbortController()
  const response = await fetch(`http://127.0.0.1:${String(port)}/api/browser/v2/${observation}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${savedLoginProof(home)}`,
      'omne-message-id': `m-${observation}`,
    },
    body: JSON.stringify({ tenant: savedTenant(home), ...open }),
    signal: controller.signal,
  })
  const frames: Frame[] = []
  const reader = response.body?.pipeThrough(new TextDecoderStream()).getReader()
  let text = ''
  try {
    while (!enough(frames)) {
      const chunk = await reader?.read()
      if (chunk === undefined || chunk.done) break
      const blocks = (text + chunk.value).split('\n\n')
      text = blocks.pop() ?? ''
      for (const block of blocks) {
        if (!block.startsWith('data: ')) continue
        const event = JSON.parse(block.slice('data: '.length)) as { kind: string; frame?: Frame }
        if (event.kind === 'frame' && event.frame !== undefined) frames.push(event.frame)
      }
    }
    return { type: response.headers.get('content-type'), frames }
  } finally {
    controller.abort()
  }
}
type Frame = Readonly<Record<string, any> & { kind: string }>
const SEND = { mode: 'delegate', agent: 'general-purpose', instruction: 'Look at the check.' }
const ROOM = { width: 480, height: 640, pixels: 480 }
const HELD = { holder: 'agent', locked: false }

describe('browser/v2 on the release tree', () => {
  it(
    'has no tab and finds none where the host offers no browser, its watch opens without a change, and what the browser keeps is there to list, delete and clear',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const options = { script: toolCallsThenText(() => []), permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const { session } = await inOneRound(tree, 'say hello')
        const ask = (operation: string, body: Record<string, unknown>) =>
          browserApi(tree, operation, body)
        expect(await ask('list-tabs', { session })).toMatchObject({
          outcome: 'succeeded',
          body: { tabs: [] },
        })
        for (const operation of ['read-tab', 'take-tab', 'lock-tab', 'unlock-tab', 'close-tab'])
          expect(await ask(operation, { tab: 'nonsense.1.1' }), operation).toMatchObject({
            outcome: 'not-found',
          })
        const watch = await observed(tree, 'observe-browser', {}, () => true)
        expect(watch.type).toBe('text/event-stream; charset=utf-8')
        expect(await ask('list-remembered', {})).toMatchObject({
          outcome: 'succeeded',
          body: { entries: [] },
        })
        expect(await ask('delete-remembered', { site: 'site.test', name: 'ada' })).toMatchObject({
          outcome: 'not-found',
        })
        expect(await ask('clear-identity', {})).toMatchObject({ outcome: 'succeeded' })
        const catalog = await tree.clients.slashCommand['read-catalog']({
          tenant: tenantOf(savedTenant(tree.home)),
          session: sessionRef(session),
        })
        if (catalog.outcome !== 'succeeded') throw new Error(JSON.stringify(catalog))
        expect(catalog.body.entries).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              full: 'skill:browser-use',
              kind: 'reference',
              name: 'browser-use',
            }),
          ]),
        )
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'shows a session its own tabs and those of an agent it sent out, gives the live picture of one, and takes no input for a tab the agent has',
    { tags: ['slow'], timeout: 480_000 },
    async ({ skip }) => {
      skip(!browsable, 'the browser host is packaged on macOS only')
      const site = await serveTestSite()
      const opening = (id: string, path: string) => ({
        id,
        tool: 'Browser',
        arguments: JSON.stringify({ command: 'open', params: { url: `${site.origin}${path}` } }),
      })
      const script = toolCallsByRequest(asked => {
        if (asked.mentions(DISPATCHED))
          return asked.mentions('call_child') ? [] : [opening('call_child', '/check')]
        if (asked.mentions('another matter') && !asked.mentions('call_other'))
          return [opening('call_other', '/form')]
        if (asked.mentions('another matter') || asked.answered) return []
        return [opening('call_open', '/form'), call('call_send', 'dispatch', SEND)]
      })
      try {
        const options = { script, permission: 'bypass-permissions', hostBrowser: BROWSER_HOST }
        const exitCode = await onReleaseTree(options, async tree => {
          const ask = (operation: string, body: Record<string, unknown>) =>
            browserApi(tree, operation, body)
          const session = await tree.startSession('open the form and send somebody to the check')
          const other = await tree.startSession('another matter')
          const tabsOf = (of: string, count: number) =>
            pollUntil(
              `${String(count)} tabs of ${of}`,
              () => ask('list-tabs', { session: of }),
              ({ body }) =>
                body['tabs']?.filter((each: Frame) => each['title'] !== '').length === count,
            )
          const mine = (await tabsOf(session, 2)).body['tabs'] as Frame[]
          const own = mine.find(each => each['session'] === session)
          const sent = mine.find(each => each['session'] !== session)
          expect(own).toMatchObject({ url: `${site.origin}/form`, hold: HELD })
          expect(sent).toMatchObject({ url: `${site.origin}/check`, hold: HELD })
          const theirs = (await tabsOf(other, 1)).body['tabs'] as Frame[]
          expect(theirs[0]).toMatchObject({ session: other, url: `${site.origin}/form` })
          const childs = (await tabsOf(sent!['session'], 1)).body['tabs'] as Frame[]
          expect(childs[0]!['tab']).toBe(sent!['tab'])
          expect((await ask('read-tab', { tab: sent!['tab'] })).body).toMatchObject({
            session: sent!['session'],
          })

          const { tab } = own as Frame
          const { frames } = await observed(tree, 'observe-tab', { tab, ...ROOM }, seen =>
            seen.some(({ kind }) => kind === 'picture'),
          )
          expect(frames.find(({ kind }) => kind === 'held')).toMatchObject({ hold: HELD })
          expect(frames.find(({ kind }) => kind === 'picture')).toMatchObject({
            codec: expect.stringMatching(/^avc1/u),
            width: ROOM.pixels,
          })
          const input = { tab, by: 'e2e', number: 1, inputs: [{ act: 'back' }] }
          expect(await ask('use-tab', input)).toMatchObject({
            outcome: 'conflict',
            body: { reason: 'not-operating' },
          })
          expect(
            (await observed(tree, 'observe-browser', {}, seen => seen.length > 0)).frames[0],
          ).toEqual({ kind: 'changed' })
          expect(await ask('list-tabs', { session: 'f'.repeat(64) })).toMatchObject({
            outcome: 'denied',
          })
        })
        expect(exitCode).toBe(0)
      } finally {
        await site.close()
      }
    },
  )
})

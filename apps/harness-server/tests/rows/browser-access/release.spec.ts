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
import { onReleaseTree, toolCallsThenText, toolResults } from '../../support/release-tree.ts'

/** What observe-browser answers with when it is opened: an event stream once admitted; the stream is closed at once. */
async function opens(port: number, home: string): Promise<string | null> {
  const controller = new AbortController()
  const response = await fetch(`http://127.0.0.1:${String(port)}/api/browser/v1/observe-browser`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${savedLoginProof(home)}`,
      'omne-message-id': 'm-opens',
    },
    body: JSON.stringify({ tenant: savedTenant(home) }),
    signal: controller.signal,
  })
  controller.abort()
  return response.headers.get('content-type')
}

/** The first frame of observe-browser, read off the event stream, then the stream is closed. */
async function firstFrame(port: number, home: string): Promise<unknown> {
  const controller = new AbortController()
  const response = await fetch(`http://127.0.0.1:${String(port)}/api/browser/v1/observe-browser`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${savedLoginProof(home)}`,
      'omne-message-id': 'm-observe',
    },
    body: JSON.stringify({ tenant: savedTenant(home) }),
    signal: controller.signal,
  })
  const reader = response.body?.getReader()
  let buffered = ''
  try {
    for (;;) {
      const chunk = await reader?.read()
      if (chunk === undefined || chunk.done) return undefined
      buffered += new TextDecoder().decode(chunk.value)
      for (const block of buffered.split('\n\n')) {
        if (!block.startsWith('data: ')) continue
        const event = JSON.parse(block.slice('data: '.length)) as { kind: string; frame?: unknown }
        if (event.kind === 'frame') return event.frame
      }
    }
  } finally {
    controller.abort()
  }
}

describe('browser/v1 on the release tree', () => {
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
        for (const operation of ['show-tab', 'hide-tab', 'return-tab', 'read-tab-picture'])
          expect(await ask(operation, { tab: 'nonsense.1.1' }), operation).toMatchObject({
            outcome: 'not-found',
          })
        expect(await opens(tree.port, tree.home)).toBe('text/event-stream; charset=utf-8')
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
    'lists the tab the agent opened, gives its picture, and leaves a tab the agent holds as it is',
    { tags: ['slow'], timeout: 480_000 },
    async ({ skip }) => {
      skip(!browsable, 'the browser host is packaged on macOS only')
      const site = await serveTestSite()
      try {
        const open = JSON.stringify({ command: 'open', params: { url: `${site.origin}/form` } })
        const options = {
          script: toolCallsThenText(() => [{ id: 'call-open', tool: 'Browser', arguments: open }]),
          permission: 'bypass-permissions',
          hostBrowser: BROWSER_HOST,
        }
        const exitCode = await onReleaseTree(options, async tree => {
          const { session, entries } = await inOneRound(tree, 'open the form')
          const tab = /tab=(\S+)/u.exec(toolResults(entries)[0] ?? '')?.[1] ?? ''
          expect(tab).not.toBe('')
          const ask = (operation: string, body: Record<string, unknown>) =>
            browserApi(tree, operation, body)

          expect(await ask('list-tabs', { session })).toMatchObject({
            outcome: 'succeeded',
            body: { tabs: [{ tab, holder: 'agent', url: `${site.origin}/form` }] },
          })
          const picture = await ask('read-tab-picture', { tab })
          expect(picture).toMatchObject({
            outcome: 'succeeded',
            body: { tab: { tab, holder: 'agent', url: `${site.origin}/form` } },
          })
          expect(picture.body['picture']['width']).toBeGreaterThan(0)
          expect(String(picture.body['picture']['bytes']).length).toBeGreaterThan(100)
          expect(await firstFrame(tree.port, tree.home)).toEqual({ kind: 'changed' })
          for (const operation of ['hide-tab', 'return-tab'])
            expect(await ask(operation, { tab })).toMatchObject({ outcome: 'succeeded' })
          expect(await ask('list-tabs', { session })).toMatchObject({
            body: { tabs: [{ tab, holder: 'agent' }] },
          })
          expect(await ask('return-tab', { tab: 'nonsense.1.1' })).toMatchObject({
            outcome: 'not-found',
          })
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

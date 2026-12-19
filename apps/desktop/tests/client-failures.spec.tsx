// @vitest-environment happy-dom
// C207: When a client plugin's render function throws (either in a slot Item or on a render/part-render point),
// the shell falls back to the built-in drawing and records a draw failure; when an event handler inside that
// plugin's drawn block throws (or an action on shell.actions throws), the shell records an event failure;
// and plugin-ui reports both immediately to the server.
import { Context } from '@deepseek-ai/cordis'
import * as ui from '@omne-harness/ui-kit'
import React from 'react'
import { serverPointsContract } from '@omne-harness/client-assembly'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { pluginProtocol } from '@omne-harness/plugin-protocol'
import { createPluginUiModule } from '@omne-harness/plugin-ui/cordis'
import { defineRenderPoint, type ShellLogin } from '@omne-harness/shell-contract'
import { servePoint, serveProtocol } from '@omne-harness/shell-contract/testing'
import { fireEvent, render } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { DrawnBy, Item, Troubles } from '../src/page/shell/item.tsx'
import { DesktopShell, shellPlugin } from '../src/page/shell/service.ts'
import { createShellState } from '../src/page/shell/state.ts'
import { quietConnection } from './support/shell-setup.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

const login: ShellLogin = {
  state: () => 'signed-in',
  subscribe: () => () => undefined,
  login: async () => 'signed-in',
  logout: async () => 'signed-out',
}

const probeCard = defineRenderPoint<{ title: string }>({
  name: 'probe.card',
  title: '探针卡片',
  key: 'card kind',
  summary: 'How one probe card is drawn.',
  subject: 'card title ({ title: string })',
  example: [
    '{"point":"probe.card","key":"note","module":"card.js","export":"card"}',
    'card.js:',
    'export const card = ({ React }) => ({ subject }) => React.createElement("span", null, subject.title)',
  ].join('\n'),
})

it('reports both render-throw fallbacks and in-block event-handler throws to the server without waiting for another tree change (C207)', async () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const root = new Context()
  const state = createShellState(login)
  await root.plugin(DynamisService)
  await root.plugin(shellPlugin(state))
  root.reflect.provide('connection', quietConnection)
  await servePoint(root, serverPointsContract, {
    keys: () => undefined,
    subscribe: () => () => undefined,
  })

  const shell = root.get('shell') as unknown as DesktopShell
  probeCard.declare(shell)
  state.scope.set(TENANT)

  const reports: Record<string, unknown>[] = []
  let pushChange: (() => void) | undefined
  const fakePluginClient = {
    'list-wanted': async () => ({
      outcome: 'succeeded' as const,
      body: {
        plugins: [
          {
            name: 'broken-ui',
            version: 'v1',
            manifest: JSON.stringify({
              schema: 1,
              name: 'broken-ui',
              summary: 'Has a crashing render card and a page whose click handler throws.',
              client: {
                members: [
                  { point: 'probe.card', key: 'note', module: 'card.js', export: 'card' },
                  {
                    point: 'shell.pages',
                    key: '',
                    id: 'broken-page',
                    title: '坏页',
                    rank: 10,
                    module: 'page.js',
                    export: 'page',
                  },
                ],
              },
            }),
            files: [
              { path: 'card.js', digest: `sha256:${'1'.repeat(64)}`, bytes: 32 },
              { path: 'page.js', digest: `sha256:${'2'.repeat(64)}`, bytes: 32 },
            ],
          },
        ],
      },
    }),
    'report-loaded': async (body: Record<string, unknown>) => {
      reports.push(body)
      return { outcome: 'succeeded' as const, body: {} }
    },
    observe: {
      async *'observe-wanted'(
        _open: unknown,
        { signal }: { signal: AbortSignal },
      ): AsyncGenerator<{ kind: 'changed' }> {
        yield { kind: 'changed' }
        await new Promise<void>(resolve => {
          pushChange = resolve
          signal.addEventListener('abort', () => resolve(), { once: true })
        })
      },
    },
  }
  void pushChange
  await serveProtocol(root, pluginProtocol, fakePluginClient)

  await root.plugin(
    createPluginUiModule({
      clientId: () => 'desk-c207',
      backoff: { delayMs: () => 5 },
      code: {
        given: { React, ui },
        load: async (_name, _version, path) => {
          if (path === 'card.js') {
            return {
              card: () => () => {
                throw new Error('CARD-RENDER-THREW-77')
              },
            }
          }
          return {
            page: ({ React: R }: { React: typeof React }) => ({
              id: 'broken-page',
              title: '坏页',
              order: 10,
              icon: 'file',
              render: () =>
                R.createElement(
                  'button',
                  {
                    type: 'button',
                    onClick: () => {
                      throw new Error('PAGE-CLICK-THREW-88')
                    },
                  },
                  '点我报错',
                ),
            }),
          }
        },
      },
    }),
  )

  await vi.waitFor(() => {
    const last = reports.at(-1) as { plugins?: { name: string; state: string }[] } | undefined
    expect(last?.plugins).toMatchObject([{ name: 'broken-ui', state: 'loaded' }])
  })

  const pageItem = state.slots.items('pages').find(p => p.id === 'broken-page')
  expect(pageItem).toBeDefined()

  const telling = (point: string, id: string, moment: 'draw' | 'event') =>
    state.slots.told(point, id, moment)
  const drawnBy = (point: string, id: string) => state.slots.tenantPluginAt(point, '', id)

  const drawn = render(
    <Troubles.Provider value={telling}>
      <DrawnBy.Provider value={drawnBy}>
        <div>
          {probeCard.draw(shell, 'note', { title: '你好' }, () => (
            <span>自带卡片回退</span>
          ))}
          <Item
            at={{ point: 'shell.pages', id: 'broken-page' }}
            scope={TENANT}
            render={() => pageItem!.render({ scope: TENANT })}
          />
        </div>
      </DrawnBy.Provider>
    </Troubles.Provider>,
  )

  // 1. Render function threw -> fell back to generic drawing!
  expect(drawn.getByText('自带卡片回退')).toBeDefined()

  // 2. Click inside the plugin's page block -> handler throws!
  const btn = drawn.getByRole('button', { name: '点我报错' })
  try {
    fireEvent.click(btn)
  } catch {
    // happy-dom or React may rethrow or dispatch window error
  }

  // Both draw and event failures must be reported to the server without any further plugin list change!
  await vi.waitFor(() => {
    const last = reports.at(-1) as {
      plugins?: {
        name: string
        failures?: { point: string; key: string; id: string; moment: string; says: string }[]
      }[]
    }
    const failures = last?.plugins?.[0]?.failures ?? []
    expect(failures).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          point: 'probe.card',
          key: 'note',
          moment: 'draw',
          says: expect.stringContaining('CARD-RENDER-THREW-77'),
        }),
        expect.objectContaining({
          point: 'shell.pages',
          id: 'broken-page',
          moment: 'event',
          says: expect.stringContaining('PAGE-CLICK-THREW-88'),
        }),
      ]),
    )
  })

  drawn.unmount()
  await root.fiber.dispose()
  quiet.mockRestore()
})

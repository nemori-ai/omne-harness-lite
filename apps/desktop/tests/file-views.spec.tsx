// @vitest-environment happy-dom
import { Context } from '@deepseek-ai/cordis'
import { serverPointsContract } from '@omne-harness/client-assembly'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import type { FileSource, SourceNews } from '@omne-harness/file-view-contract'
import { createFileViewUiModule, fileViewerKey } from '@omne-harness/file-view-ui/cordis'
import { pluginProtocol } from '@omne-harness/plugin-protocol'
import { asleepPluginsKey, createPluginUiModule } from '@omne-harness/plugin-ui/cordis'
import type { ShellLogin } from '@omne-harness/shell-contract'
import { providedOn, servePoint, serveProtocol } from '@omne-harness/shell-contract/testing'
import * as ui from '@omne-harness/ui-kit'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createHash } from 'node:crypto'
import React, { useState } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import { DesktopShell, shellPlugin } from '../src/page/shell/service.ts'
import { createShellState } from '../src/page/shell/state.ts'
import { storedText } from '../src/page/shell/tenant-text.ts'
import { quietConnection } from './support/shell-setup.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'
const login: ShellLogin = {
  state: () => 'signed-in',
  subscribe: () => () => undefined,
  login: async () => 'signed-in',
  logout: async () => 'signed-out',
}
Object.assign(Element.prototype, {
  animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
})
afterEach(cleanup)

type Held = Readonly<{ name: string; version: string; view: () => object; key?: string }>

function source(name: string, text: string): FileSource & { become: (text: string) => void } {
  const listeners = new Set<(news: SourceNews) => void>()
  const factsOf = (bytes: Uint8Array) => ({
    name,
    origin: name,
    bytes: bytes.byteLength,
    version: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
    scriptsOpen: 'reading' as const,
    access: { kind: 'read-only' as const, reason: '用例里的文件不能改' },
  })
  let bytes = new TextEncoder().encode(text)
  let facts = factsOf(bytes)
  return {
    identity: name,
    facts: () => facts,
    read: async () => ({ kind: 'read', bytes }),
    watch: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    become(next) {
      bytes = new TextEncoder().encode(next)
      facts = factsOf(bytes)
      for (const listener of listeners) listener({ kind: 'changed' })
    },
  }
}

async function world() {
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
  state.scope.set(TENANT)
  let held: readonly Held[] = []
  let wake: () => void = () => undefined
  const reports: Record<string, unknown>[] = []
  await serveProtocol(root, pluginProtocol, {
    'list-wanted': async () => ({
      outcome: 'succeeded' as const,
      body: {
        plugins: held.map(({ name, version, key = '.excalidraw' }) => ({
          name,
          version,
          manifest: JSON.stringify({
            schema: 1,
            name,
            summary: 's',
            client: {
              members: [
                {
                  point: 'file-view.views',
                  key,
                  id: 'excalidraw',
                  title: 'Excalidraw 画布',
                  module: 'view.js',
                  export: 'view',
                },
              ],
            },
          }),
          files: [{ path: 'view.js', digest: `sha256:${'1'.repeat(64)}`, bytes: 32 }],
        })),
      },
    }),
    'report-loaded': async (body: Record<string, unknown>) => {
      reports.push(body)
      return { outcome: 'succeeded' as const, body: {} }
    },
    observe: {
      async *'observe-wanted'(_: unknown, { signal }: { signal: AbortSignal }) {
        while (!signal.aborted) {
          yield { kind: 'changed' as const }
          await new Promise<void>(resolve => {
            wake = resolve
            signal.addEventListener('abort', () => resolve(), { once: true })
          })
        }
      },
    },
  })
  const kept = new Map<string, string>()
  const store = {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, text: string) => void kept.set(key, text),
  }
  await root.plugin(
    createFileViewUiModule({
      asleep: asleepPluginsKey,
      picks: storedText(() => store, 'omne.file-views'),
    }),
  )
  await root.plugin(
    createPluginUiModule({
      backoff: { delayMs: () => 5 },
      code: {
        given: { React, ui },
        load: async name => ({ view: held.find(each => each.name === name)!.view }),
      },
    }),
  )
  const hold = (next: readonly Held[]) =>
    act(async () => {
      held = next
      wake()
      await new Promise(resolve => setTimeout(resolve, 20))
    })
  return { root, shell, hold, reports, store, viewer: providedOn(shell, fileViewerKey)! }
}

const drawing =
  (says: string, version = '1') =>
  (): Held => ({
    name: 'excalidraw-view',
    version,
    view: () => ({
      id: 'excalidraw',
      render: ({ subject }: { subject: { bytes: Uint8Array } }) =>
        React.createElement('p', { className: 'drawn' }, `${says} ${subject.bytes.byteLength}`),
    }),
  })

function Typing() {
  const [text, setText] = useState('')
  return <input aria-label="输入消息" value={text} onChange={e => setText(e.target.value)} />
}

it('a plugin put in while a file is open draws it in place, what was being typed beside it stays, and taken out the text is back', async () => {
  const w = await world()
  render(
    <>
      <Typing />
      {w.viewer.draw({ source: source('结算.excalidraw', '{"type":"excalidraw"}') })}
    </>,
  )
  await screen.findByText('还没有能画这种文件的 Plugin，先按文字显示')
  const input = screen.getByLabelText('输入消息') as HTMLInputElement
  input.focus()
  fireEvent.change(input, { target: { value: '写到一半' } })
  await w.hold([drawing('图')()])
  expect(await screen.findByText('图 21')).not.toBeNull()
  expect([input.isConnected, input.value, document.activeElement === input]).toEqual([
    true,
    '写到一半',
    true,
  ])
  await w.hold([])
  await screen.findByText('还没有能画这种文件的 Plugin，先按文字显示')
  expect(document.querySelector('.drawn')).toBeNull()
})

it('a drawing that throws stops nothing but itself: another file goes on, the way to the text works, its plugin is told', async () => {
  const quiet = vi.spyOn(console, 'error').mockImplementation(() => undefined)
  const w = await world()
  let isBroken = true
  const picture = source('一.excalidraw', '{"type":"excalidraw"}')
  render(
    <>
      <section aria-label="图">{w.viewer.draw({ source: picture })}</section>
      <section aria-label="旁边">{w.viewer.draw({ source: source('b.md', '# 旁边的') })}</section>
    </>,
  )
  await w.hold([
    {
      name: 'shaky',
      version: '1',
      view: () => ({
        id: 'excalidraw',
        render: () => {
          if (isBroken) throw new Error('缺了 elements')
          return React.createElement('p', null, '好了')
        },
      }),
    },
  ])
  await screen.findByText(
    'Plugin「shaky」的「Excalidraw 画布」画不出这个文件：缺了 elements。下面是它的原文',
  )
  expect(document.querySelector('.omne-media-code')).not.toBeNull()
  expect(screen.getByRole('heading', { name: '旁边的' })).not.toBeNull()
  await waitFor(() =>
    expect(w.reports.at(-1)?.['plugins']).toMatchObject([
      {
        name: 'shaky',
        failures: [
          {
            point: 'file-view.views',
            key: '.excalidraw',
            id: 'excalidraw',
            moment: 'draw',
            says: expect.stringContaining('缺了 elements') as unknown,
          },
        ],
      },
    ]),
  )
  isBroken = false
  await act(async () => picture.become('{"type":"excalidraw","elements":[]}'))
  await screen.findByText('好了')
  quiet.mockRestore()
})

it('one that is held and fails to load is told by name; another file of another kind says nothing of it', async () => {
  const w = await world()
  await w.hold([
    {
      name: 'broken-view',
      version: '1',
      view: () => {
        throw new Error('boom')
      },
    },
  ])
  render(<>{w.viewer.draw({ source: source('一.excalidraw', '{}') })}</>)
  await screen.findByText(
    '能画它的 Plugin「broken-view」没有装成，原因在「资产」里它那一页。先按文字显示',
  )
  cleanup()
  render(<>{w.viewer.draw({ source: source('一.other', '{}') })}</>)
  await screen.findByText('还没有能画这种文件的 Plugin，先按文字显示')
})

it('what a person picked is kept on the device by the ending of the name', async () => {
  const w = await world()
  await w.hold([drawing('图')()])
  render(<>{w.viewer.draw({ source: source('一.excalidraw', '{}') })}</>)
  await screen.findByText('图 2')
  fireEvent.keyDown(screen.getByRole('button', { name: '用别的打开' }), { key: 'Enter' })
  fireEvent.click(await screen.findByRole('menuitemradio', { name: '文字与代码' }))
  await waitFor(() => expect(document.querySelector('.omne-media-code')).not.toBeNull())
  expect(JSON.parse(w.store.getItem('omne.file-views') ?? '')).toEqual({
    format: 'omne/file-views@1',
    picked: { '.excalidraw': { by: 'official', id: 'text' } },
  })
})

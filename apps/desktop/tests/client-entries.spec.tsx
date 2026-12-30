// @vitest-environment happy-dom
// Every open point, lent port, guest form and handed name of the client tree is self-describing (C101, C102, C103, C104, C106),
// and every exemplar's client side installs on the real desktop client tree with every open code point and client port covered (C107).
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import * as ui from '@omne-harness/ui-kit'
import { cleanup, render, screen } from '@testing-library/react'
import React from 'react'
import { serverPointsContract } from '@omne-harness/client-assembly'
import { list } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { pluginOfFiber, readManifest } from '@omne-harness/plugin-protocol'
import { describedOf, handedEntries, installOn, runtimeText } from '@omne-harness/plugin-ui'
import { shapeProblem, type Shape } from '@omne-harness/shape'
import { tenantScope, type ShellLogin } from '@omne-harness/shell-contract'
import type { ShellService } from '@omne-harness/shell-contract/cordis'
import { servePoint, serveProtocol } from '@omne-harness/shell-contract/testing'
import { expect, it } from 'vitest'
import { assembly } from '../src/page/assembly.tsx'
import { GIVEN_ENTRIES } from '../src/page/handed.ts'
import { tokenOf, tokensOf } from '../src/page/shell/changes-sheet.ts'
import { shellPlugin } from '../src/page/shell/service.ts'
import { createShellState } from '../src/page/shell/state.ts'
import { scopeStore, widgetShellPlugin } from '../src/page/widgets/shell.ts'
import { assetStudioExemplar } from '../../harness-server/src/rows/asset-categories/exemplar.ts'
import { canvasDrbCardsExemplar } from '../../harness-server/src/rows/canvas/exemplar.ts'
import { recipeBoxExemplar } from '../../harness-server/src/rows/workspace/exemplar.ts'
import { liveScreenHelperExemplar } from '../../harness-server/src/rows/live/exemplar.ts'
import { pictureDropboxExemplar } from '../../harness-server/src/rows/media/exemplar.ts'
import { outboundNotifierExemplar } from '../../harness-server/src/rows/notification/exemplar.ts'
import { notesBoardExemplar } from '../../harness-server/src/rows/plugin-storage/exemplar.ts'
import { scheduledDigestExemplar } from '../../harness-server/src/rows/schedule/exemplar.ts'
import {
  pointedNotesExemplar,
  sessionRelayExemplar,
} from '../../harness-server/src/rows/session-before-intake/exemplar.ts'
import { quietConnection } from './support/shell-setup.tsx'

const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

const TOKENS = join(import.meta.dirname, '../../../packages/frontend/ui-kit/src/styles/tokens.css')

const login: ShellLogin = {
  state: () => 'signed-in',
  subscribe: () => () => undefined,
  login: async () => 'signed-in',
  logout: async () => 'signed-out',
}

const silent = () =>
  new Proxy({}, { get: (_, name) => (name === 'observe' ? {} : () => new Promise(() => {})) })

async function signedIn() {
  const sheet = document.createElement('style')
  sheet.textContent = readFileSync(TOKENS, 'utf8')
  document.head.append(sheet)
  const root = new Context()
  const state = createShellState(login, {
    knowsToken: tokenOf(document),
    tokens: tokensOf(document),
  })
  await root.plugin(DynamisService)
  await root.plugin(shellPlugin(state))
  root.reflect.provide('connection', quietConnection)
  await servePoint(root, serverPointsContract, {
    keys: () => undefined,
    subscribe: () => () => undefined,
  })
  for (const protocol of assembly.protocols) await serveProtocol(root, protocol, silent())
  for (const module of assembly.modules) await root.plugin(module)
  state.scope.set(TENANT)
  let inside: ShellService | undefined
  await root.plugin({ name: 'loader', inject: ['shell'], apply: ctx => void (inside = ctx.shell) })
  return { root, shell: inside! }
}

async function signedInWidgets() {
  const root = new Context()
  const scope = scopeStore()
  await root.plugin(DynamisService)
  await root.plugin(widgetShellPlugin({ login, scope }))
  scope.set(TENANT)
  let inside: ShellService | undefined
  await root.plugin({ name: 'loader', inject: ['shell'], apply: ctx => void (inside = ctx.shell) })
  return { root, shell: inside! }
}

const EXEMPLARS = [
  pictureDropboxExemplar,
  notesBoardExemplar,
  sessionRelayExemplar,
  pointedNotesExemplar,
  liveScreenHelperExemplar,
  outboundNotifierExemplar,
  canvasDrbCardsExemplar,
  recipeBoxExemplar,
  assetStudioExemplar,
  scheduledDigestExemplar,
] as const

it('every open client point, lent port, guest form and handed name is self-describing (C101, C103, C104, C106)', async () => {
  const { shell } = await signedIn()
  const described = shell.described()
  const reported = describedOf(described)
  const wrong: string[] = []

  for (const point of described.points) {
    const { contract, form } = point
    const isOpen = contract.scopes === undefined || contract.scopes === 'all'
    if (isOpen) {
      if (!contract.title.trim()) wrong.push(`${point.name}: empty title`)
      if (!point.summary.trim()) wrong.push(`${point.name}: empty summary`)
      if (!contract.trial.trim()) wrong.push(`${point.name}: empty trial`)
      if (!(form?.example ?? contract.example)?.trim()) wrong.push(`${point.name}: empty example`)
      const shapeErr = shapeProblem(contract.item.shape)
      if (shapeErr !== null) wrong.push(`${point.name}: shape invalid: ${shapeErr}`)
    }
    if (form !== undefined) {
      const formErr = shapeProblem(form.takes)
      if (formErr !== null) wrong.push(`${point.name} form: takes shape invalid: ${formErr}`)
    }
  }

  const ports = described.ports ?? []
  expect(ports.map(p => p.key)).toEqual(['call', 'observe'])
  for (const port of ports) {
    for (const [methodName, method] of Object.entries(port.methods)) {
      const err = shapeProblem(method.takes as Shape)
      if (err !== null) wrong.push(`port ${port.key}.${methodName}: takes invalid: ${err}`)
      if (!method.answers.trim()) wrong.push(`port ${port.key}.${methodName}: empty answers`)
    }
  }
  expect(reported.ports?.map(p => p.key)).toEqual(['call', 'observe'])

  const code = {
    given: { React, ui },
    entries: GIVEN_ENTRIES,
    load: async () => ({}),
  }
  const entries = handedEntries(code)
  const byName = new Map(entries.map(e => [e.name, e]))
  for (const exported of Object.keys(ui)) {
    const qualified = `ui.${exported}`
    if (!byName.has(qualified)) wrong.push(`handed ui export missing entry: ${qualified}`)
  }
  expect(runtimeText(code).length).toBeGreaterThan(80)
  expect(wrong).toEqual([])
})

it('every exemplar client side installs on the desktop client tree and covers every open client code point and port (C107, C103)', async () => {
  const { root, shell } = await signedIn()
  const widgets = await signedInWidgets()
  const scope = tenantScope(TENANT)
  const usedPoints = new Set<string>()
  const usedPorts = new Set<string>()

  for (const entry of EXEMPLARS) {
    const parsed = readManifest(entry.item.files['plugin.json'] ?? '')
    if (parsed.kind !== 'read') throw new Error(parsed.reason)
    for (const need of parsed.manifest.client?.needs ?? []) {
      usedPorts.add(need)
      const proto = /^([a-z0-9-]+)\/v(\d+)$/u.exec(need)
      if (proto !== null && !assembly.protocols.some(p => p.name === proto[1])) {
        await serveProtocol(root, { name: proto[1]!, major: Number(proto[2]) }, silent())
      }
    }
  }

  for (const entry of EXEMPLARS) {
    const parsed = readManifest(entry.item.files['plugin.json'] ?? '')
    if (parsed.kind !== 'read') throw new Error(parsed.reason)
    const { name, client } = parsed.manifest
    if (client === undefined || client.members.length === 0) continue
    for (const m of client.members) usedPoints.add(m.point)

    const carriedMembers = client.members.filter(m => !m.point.startsWith('desk.'))
    const deskMembers = client.members.filter(m => m.point.startsWith('desk.'))
    const loaderCode = {
      given: { React, ui },
      load: async (_plugin: string, _version: string, path: string) =>
        import(
          /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(entry.item.files[path] ?? '')}`
        ),
    }

    if (carriedMembers.length > 0) {
      const installed = await installOn(
        shell,
        {
          name,
          version: 'v1',
          members: carriedMembers,
          ...(client.needs !== undefined && { needs: client.needs }),
        },
        scope,
        loaderCode,
      )
      expect(installed.kind, `${name}: ${JSON.stringify(installed)}`).toBe('installed')
      for (const member of carriedMembers) {
        const read = list(root.dynamis.registry(), member.point, null, scope)
        const mine =
          read.kind === 'read'
            ? read.items.filter(item => pluginOfFiber(item.entry.instance.fiber) === name)
            : []
        expect(mine.length, `${name} -> ${member.point} in effect`).toBeGreaterThan(0)
      }
    }

    if (deskMembers.length > 0) {
      const installed = await installOn(
        widgets.shell,
        { name, version: 'v1', members: deskMembers },
        scope,
        loaderCode,
      )
      expect(installed.kind, `${name} (widgets): ${JSON.stringify(installed)}`).toBe('installed')
      for (const member of deskMembers) {
        const read = list(widgets.root.dynamis.registry(), member.point, null, scope)
        const mine =
          read.kind === 'read'
            ? read.items.filter(item => pluginOfFiber(item.entry.instance.fiber) === name)
            : []
        expect(mine.length, `${name} -> ${member.point} in effect on widget shell`).toBeGreaterThan(
          0,
        )
      }
    }
  }

  const openClientCodePoints = shell
    .described()
    .points.filter(
      p =>
        (p.contract.scopes === undefined || p.contract.scopes === 'all') &&
        p.contract.binding === 'run' &&
        (p.contract.item.kind === 'pure' || p.contract.item.kind === 'effect'),
    )
    .map(p => p.name)
  const uncoveredPoints = openClientCodePoints.filter(pt => !usedPoints.has(pt))
  expect(uncoveredPoints, 'every open client code point is used by an exemplar').toEqual([])
  expect(usedPorts.has('call') && usedPorts.has('observe'), 'both client ports covered').toBe(true)
})

it('the page of the picture exemplar shows a named button to pick a file with, and no file box of the browser', async () => {
  const { page } = await import(
    /* @vite-ignore */ `data:text/javascript,${encodeURIComponent(pictureDropboxExemplar.item.files['page.js'] ?? '')}`
  )
  render(page({ React, ui, ports: {} }).render({ scope: TENANT }))
  expect(screen.getByRole('button', { name: 'Choose a picture' })).toBeTruthy()
  const boxes = [...document.querySelectorAll<HTMLInputElement>('input[type="file"]')]
  expect(boxes.map(box => [box.hidden, box.accept])).toEqual([[true, 'image/*']])
  cleanup()
})

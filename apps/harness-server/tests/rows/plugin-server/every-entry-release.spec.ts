// @module-tag slow
// Every open point, lent port, guest form and official contribution on the server tree is self-describing
// and in effect, with an empty gap list (C101, C102, C103, C104, C109, C210).
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { scopeOfLayer } from '@omne-harness/assets'
import { assetCategoriesKey } from '@omne-harness/assets-cordis-contract'
import type { AssetCategoriesService } from '@omne-harness/assets-cordis-contract/cordis'
import { CATALOG, deployment, list, report, type Contract } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import {
  GUEST_FORMS_POINT,
  PORTS_POINT,
  type GuestFormItem,
  type PortItem,
} from '@omne-harness/plugin-host-local'
import { answerExtensionPoints, attachExtensionSight } from '@omne-harness/plugin-tools'
import { shapeProblem } from '@omne-harness/shape'
import { createExtensionSights } from '../../../src/rows/tool-bindings/extension-points.ts'
import {
  pluginServerKey,
  type PluginServerService,
} from '../../../src/rows/plugin-server/service.ts'
import { expect, it } from 'vitest'
import gaps from './gaps.json' with { type: 'json' }
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, pollUntil, toolCallsByRequest } from '../../support/release-tree.ts'

const FIRST_ANSWER_BYTES = 4096
const bytesOf = (text: string): number => new TextEncoder().encode(text).length

function copiedServerExample(
  rawExample: string,
  pluginName: string,
): { member: Record<string, unknown>; files: Record<string, string> } {
  const renamed = rawExample
    .split('\n')
    .map(line =>
      line
        .replaceAll('"notes.', `"${pluginName}.`)
        .replaceAll('plugin/notes"', `plugin/${pluginName}"`)
        .replaceAll('"name":"notes"', `"name":"${pluginName}"`),
    )
  const [first = '{}', ...rest] = renamed
  const files: Record<string, string> = {}
  let at: string | undefined
  for (const line of rest) {
    const named = /^(\S+\.js):$/u.exec(line)
    if (named !== null) at = named[1] ?? ''
    else if (at !== undefined) files[at] = `${files[at] ?? ''}${line}\n`
  }
  return { member: JSON.parse(first) as Record<string, unknown>, files }
}

it(
  'every open server point, lent port and guest form is complete, fits 4 KB on first look, every open point example publishes and loads effectively, and every official contribution is effective (C101, C102, C103, C104, C109, C210)',
  { tags: ['slow'], timeout: 600_000 },
  async () => {
    const gapRemaining = [...Object.keys(gaps.points), ...gaps.ports, ...gaps.guestForms]
    expect(gapRemaining, 'the gap list is empty').toEqual([])

    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const tenantRef = savedTenant(tree.home)
      const tenant = tenantOf(tenantRef)
      const scope = scopeOfLayer('tenant', tenantRef)
      const dynamis = tree.scope.get(dynamisKey) as DynamisService
      const categories = tree.scope.get(assetCategoriesKey) as AssetCategoriesService
      const pluginServer = tree.scope.get(pluginServerKey) as PluginServerService
      const registry = dynamis.registry()

      const catalog = list<Contract>(registry, CATALOG, null, deployment)
      expect(catalog.kind).toBe('read')
      const contracts = catalog.kind === 'read' ? catalog.items.map(each => each.entry.item) : []
      const wrong: string[] = []

      for (const contract of contracts) {
        const isOpen = contract.scopes === undefined || contract.scopes === 'all'
        if (!isOpen) continue
        if (!contract.title.trim()) wrong.push(`${contract.name}: empty title`)
        if (!contract.summary.trim()) wrong.push(`${contract.name}: empty summary`)
        if (!contract.trial.trim()) wrong.push(`${contract.name}: empty trial`)
        if (
          categories.view.atPoint(contract.name, tenantRef) === undefined &&
          !contract.example.trim()
        )
          wrong.push(`${contract.name}: empty example`)
        const shapeErr = shapeProblem(contract.item.shape)
        if (shapeErr !== null) wrong.push(`${contract.name}: shape invalid: ${shapeErr}`)
        if (contract.keyShape !== undefined) {
          const keyErr = shapeProblem(contract.keyShape)
          if (keyErr !== null) wrong.push(`${contract.name}: keyShape invalid: ${keyErr}`)
        }
      }

      const ports = list<PortItem>(registry, PORTS_POINT, null, deployment)
      expect(ports.kind).toBe('read')
      for (const { entry } of ports.kind === 'read' ? ports.items : []) {
        for (const [methodName, method] of Object.entries(entry.item.methods)) {
          const err = shapeProblem(method.takes)
          if (err !== null) wrong.push(`port ${entry.key}.${methodName}: takes invalid: ${err}`)
          if (!method.answers.trim()) wrong.push(`port ${entry.key}.${methodName}: empty answers`)
        }
      }

      const forms = list<GuestFormItem>(registry, GUEST_FORMS_POINT, null, deployment)
      expect(forms.kind).toBe('read')
      for (const { entry } of forms.kind === 'read' ? forms.items : []) {
        if (!entry.item.gives.trim()) wrong.push(`guest form ${entry.key}: empty gives`)
        if (!entry.item.example.trim()) wrong.push(`guest form ${entry.key}: empty example`)
        if (!entry.item.trial.trim()) wrong.push(`guest form ${entry.key}: empty trial`)
      }

      // C210: every official contribution placed at deployment scope has receipt effective.
      const instances = new Map<string, { fiber: string; generation: number }>()
      for (const contract of contracts) {
        const entries = list(registry, contract.name, null, scope)
        if (entries.kind !== 'read') continue
        for (const { entry } of entries.items) {
          if (entry.scope.length === 0) {
            instances.set(
              `${entry.instance.fiber}#${String(entry.instance.generation)}`,
              entry.instance,
            )
          }
        }
      }
      for (const instance of instances.values()) {
        for (const receipt of report(registry, instance)) {
          if (receipt.entry.scope.length === 0 && receipt.state !== 'effective') {
            wrong.push(
              `official ${instance.fiber} at ${receipt.entry.point}/${receipt.entry.key}: ${receipt.state} (${receipt.detail})`,
            )
          }
        }
      }

      const sights = createExtensionSights({
        registry: () => dynamis.registry(),
        reportsOf: async () => undefined,
        onChanged: () => () => undefined,
        process: 'test',
      })
      const sight = sights.of(tenantRef)
      const controller = new AbortController()
      attachExtensionSight({ context: { signal: controller.signal } } as never, sight)
      for (const contract of contracts) {
        const ans = await answerExtensionPoints(
          { command: 'show', params: { name: contract.name } } as never,
          { signal: controller.signal },
        )
        const text = 'ok' in ans ? ans.ok : callFailureText('OmneExtensionPoints', ans.failure)
        if (bytesOf(text) > FIRST_ANSWER_BYTES)
          wrong.push(`${contract.name}: first look ${String(bytesOf(text))} > 4096`)
      }
      sights.close()

      // C102: Read open vs closed points from the live catalog rules (no hardcoded closed-point list).
      // Every closed point refuses a tenant member; every open non-category point's example copies into a plugin,
      // publishes, loads, and stands in effect (or explicitly reports deployment lock when deployment holds a lock).
      const formByPoint = new Map(
        (forms.kind === 'read' ? forms.items : []).map(each => [each.entry.key, each.entry.item]),
      )
      const allContracts = [
        ...(list<Contract>(registry, CATALOG, CATALOG, deployment).kind === 'read' ? [] : []),
        ...contracts,
      ]
      const copyPlugins: { point: string; pluginName: string; lockedByDeployment: boolean }[] = []

      for (const contract of allContracts) {
        const isOpen =
          (contract.scopes === undefined || contract.scopes === 'all') && contract.binding === 'run'
        const cat = categories.view.atPoint(contract.name, tenantRef)
        if (!isOpen) {
          const probeName = `probe-${contract.name.replaceAll('.', '-')}`
          const res = await uploadPlugin(tree.clients.assets, tenant, probeName, {
            'plugin.json': JSON.stringify({
              schema: 1,
              name: probeName,
              summary: 'Probe closed point.',
              server: { members: [{ point: contract.name, key: 'probe', data: {} }] },
            }),
          })
          if (res.outcome !== 'invalid') {
            const settled = await pollUntil(
              `${probeName} to settle`,
              async () => pluginServer.states(tenantRef)?.get(probeName),
              state => state !== undefined && state.kind !== 'loading',
            )
            if (settled?.kind !== 'failed')
              wrong.push(`closed point ${contract.name}: probe did not fail (${settled?.kind})`)
          }
          continue
        }
        if (cat !== undefined) continue
        const exampleText = formByPoint.get(contract.name)?.example ?? contract.example
        const copyName = `copy-${contract.name.replaceAll('.', '-')}`
        const { member, files } = copiedServerExample(exampleText, copyName)
        const res = await uploadPlugin(tree.clients.assets, tenant, copyName, {
          'plugin.json': JSON.stringify({
            schema: 1,
            name: copyName,
            summary: `Copied example for ${contract.name}.`,
            server: { members: [member] },
          }),
          ...files,
        })
        if (res.outcome !== 'succeeded') {
          wrong.push(`${contract.name}: example failed to publish: ${JSON.stringify(res)}`)
          continue
        }
        const deploymentEntries = list(
          dynamis.registry(),
          contract.name,
          typeof member['key'] === 'string' && member['key'] !== '' ? member['key'] : null,
          deployment,
        )
        const lockedByDeployment =
          deploymentEntries.kind === 'read' &&
          deploymentEntries.items.some(item => item.entry.lock === true)
        copyPlugins.push({ point: contract.name, pluginName: copyName, lockedByDeployment })
      }

      for (const { point, pluginName, lockedByDeployment } of copyPlugins) {
        const settled = await pollUntil(
          `${pluginName} to settle`,
          async () => pluginServer.states(tenantRef)?.get(pluginName),
          state => state !== undefined && state.kind !== 'loading',
        )
        if (lockedByDeployment) {
          if (settled?.kind !== 'failed' || !settled.reason.includes('locked by'))
            wrong.push(
              `${point}: expected locked-by-deployment refusal, got ${JSON.stringify(settled)}`,
            )
          continue
        }
        if (settled?.kind !== 'loaded') {
          wrong.push(`${point}: example failed to load: ${JSON.stringify(settled)}`)
          continue
        }
        const nowEntries = list(dynamis.registry(), point, null, scope)
        const mine =
          nowEntries.kind === 'read'
            ? nowEntries.items.filter(each =>
                each.entry.instance.fiber.startsWith(`plugin:${pluginName}`),
              )
            : []
        if (mine.length === 0) wrong.push(`${point}: loaded example placed no effective entry`)
      }

      expect(wrong).toEqual([])
    })
    expect(exitCode).toBe(0)
  },
)

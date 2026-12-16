// @module-tag slow
// Every open point, lent port, guest form and official contribution on the server tree is self-describing
// and in effect, with an empty gap list (C101, C102, C103, C104, C109, C210).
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
import { expect, it } from 'vitest'
import gaps from './gaps.json' with { type: 'json' }
import { savedTenant } from '../../r9/support.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'

const FIRST_ANSWER_BYTES = 4096
const bytesOf = (text: string): number => new TextEncoder().encode(text).length

it(
  'every open server point, lent port and guest form is complete, fits 4 KB on first look, and every official contribution is effective (C101, C103, C104, C109, C210)',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const gapRemaining = [...Object.keys(gaps.points), ...gaps.ports, ...gaps.guestForms]
    expect(gapRemaining, 'the gap list is empty').toEqual([])

    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const tenantRef = savedTenant(tree.home)
      const scope = scopeOfLayer('tenant', tenantRef)
      const dynamis = tree.scope.get(dynamisKey) as DynamisService
      const categories = tree.scope.get(assetCategoriesKey) as AssetCategoriesService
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
        reportsOf: () => undefined,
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
        const text = 'ok' in ans ? ans.ok : ans.failure.reason
        if (bytesOf(text) > FIRST_ANSWER_BYTES)
          wrong.push(`${contract.name}: first look ${String(bytesOf(text))} > 4096`)
      }
      sights.close()

      expect(wrong).toEqual([])
    })
    expect(exitCode).toBe(0)
  },
)

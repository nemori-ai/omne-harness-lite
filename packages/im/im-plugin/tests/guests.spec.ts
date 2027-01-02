import { Context } from '@deepseek-ai/cordis'
import { declare, deployment, list, standingOf } from '@omne-harness/dynamis'
import { DynamisService, dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { IM_PROVIDERS_POINT } from '@omne-harness/im-cordis-contract'
import { GUEST_FORMS_POINT, guestFormsContract } from '@omne-harness/plugin-host-local'
import { expect, it } from 'vitest'
import { providerForm } from '../src/guests.ts'

it('whoever sees the point of platforms sees how the code of a tenant becomes one, at every moment', async () => {
  const root = new Context()
  await root.plugin(DynamisService)
  const tree = root.get(dynamisKey) as DynamisService
  tree.put([declare(guestFormsContract)])
  const seen: (readonly [boolean, boolean])[] = []
  const look = () => {
    const registry = tree.registry()
    const forms = list(registry, GUEST_FORMS_POINT, IM_PROVIDERS_POINT, deployment)
    seen.push([
      standingOf(registry, IM_PROVIDERS_POINT, deployment).kind !== 'undeclared',
      forms.kind === 'read' && forms.items.length === 1,
    ])
  }
  root.on('dynamis-cordis/changed', look)
  const form = providerForm(() => null)
  const im = root.plugin({
    name: 'im',
    inject: [dynamisKey],
    apply(ctx: Context) {
      if (!('put' in form)) throw new Error('it is put by itself')
      form.put(ctx, {})
    },
  })
  await im.await()
  look()
  await im.dispose()
  look()
  expect(seen.filter(([point, formed]) => point !== formed)).toEqual([])
  expect(seen).toContainEqual([true, true])
  expect(seen.at(-1)).toEqual([false, false])
})

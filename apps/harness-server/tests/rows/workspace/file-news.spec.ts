import type { InstanceId } from '@omne-harness/workspace-contract'
import { tenantCodec } from '@omne-harness/legal-identity'
import { createFileNews } from '@omne-harness/workspace'
import { expect, it } from 'vitest'
import { createBody, type BodyPeers } from '../../../src/locality/index.ts'
import { carryFileNews } from '../../../src/rows/workspace/file-news.ts'
import { fixtureTenant } from '../../entry/support.ts'

const TENANT = fixtureTenant('a')
const INSTANCE = 'wsi_00000000000000000000000001' as InstanceId
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))

/** Processes with units of their own; one of them may hold the tenant. */
function processes(names: readonly string[], holder: { name: string | null; live: boolean }) {
  const answers = new Map<string, Parameters<BodyPeers['answer']>[1]>()
  const units: unknown[] = []
  const asks: string[] = []
  return Object.fromEntries(
    names.map(name => {
      const heard: string[] = []
      const news = createFileNews(async () => ({
        kind: 'read',
        value: { changes: [], latest: 0, forgotten: 0 },
      }))
      news.subscribe(INSTANCE, {
        changed: change => void heard.push(`${name}:${String(change)}`),
        closed: () => undefined,
      })
      const peers: BodyPeers = {
        self: name,
        answer: (topic, by) => {
          answers.set(`${name}/${topic}`, by)
          return () => void answers.delete(`${name}/${topic}`)
        },
        async ask(owner, topic, asking) {
          asks.push(owner)
          const by = answers.get(`${owner}/${topic}`)
          if (by === undefined) throw new Error('no such process')
          return { kind: 'answered', answer: await by(structuredClone(asking)) }
        },
        async holderOf(domain) {
          units.push(domain.scope)
          return holder.name === null ? null : { owner: holder.name, live: holder.live }
        },
      }
      const drops = new Set<() => void>()
      const carrier = carryFileNews(
        { body: (topic, of, here) => createBody(() => peers, drops as never, topic, of, here) },
        () => news,
      )
      return [name, { ...carrier, heard, units, asks }]
    }),
  )
}

it('a call that settled in another process is heard where the tenant is held, and where it ran', async () => {
  const { one, two, three } = processes(['one', 'two', 'three'], { name: 'two', live: true })
  one!.tell(TENANT, INSTANCE)
  await settle()
  expect([one!.heard, two!.heard, three!.heard]).toEqual([['one:null'], ['two:null'], []])
  const text = tenantCodec.encode(TENANT)
  expect(one!.units).toEqual([{ kind: 'tenant', tenant: text.ok && text.value }])
})

it('a call that settled where the tenant is held goes to no other process', async () => {
  for (const name of ['one', null]) {
    const { one, two } = processes(['one', 'two'], { name, live: true })
    one!.tell(TENANT, INSTANCE)
    await settle()
    expect([one!.heard, two!.heard, one!.asks]).toEqual([['one:null'], [], []])
  }
})

it('one that is lost on the way fails nothing and is not sent again', async () => {
  const down = processes(['one', 'two'], { name: 'two', live: false })
  down['one']!.tell(TENANT, INSTANCE)
  const gone = processes(['one', 'two'], { name: 'two', live: true })
  gone['two']!.withdraw()
  gone['one']!.tell(TENANT, INSTANCE)
  await settle()
  expect([down['one']!.asks, down['two']!.heard]).toEqual([[], []])
  expect([gone['one']!.asks, gone['two']!.heard]).toEqual([['two'], []])
})

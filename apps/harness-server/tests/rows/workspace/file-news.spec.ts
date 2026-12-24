import type { InstanceId } from '@omne-harness/workspace-contract'
import { createFileNews } from '@omne-harness/workspace'
import { expect, it } from 'vitest'
import { createBody, type BodyPeers } from '../../../src/locality/index.ts'
import { carryFileNews } from '../../../src/rows/workspace/file-news.ts'

const INSTANCE = 'wsi_00000000000000000000000001' as InstanceId
const settle = () => new Promise<void>(resolve => setTimeout(resolve, 0))

/** Processes that each tell their own observers, and which of them are said to be there. */
function processes(names: readonly string[], slots: readonly string[] = names) {
  const answers = new Map<string, Parameters<BodyPeers['answer']>[1]>()
  const asks: string[] = []
  return Object.fromEntries(
    names.map(name => {
      const heard: string[] = []
      const news = createFileNews(async () => ({
        kind: 'read',
        value: { changes: [], position: 0, latest: 0, forgotten: 0 },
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
        holderOf: async () => null,
      }
      const carrier = carryFileNews(
        {
          body: (topic, of, here) => createBody(() => peers, new Set(), topic, of, here),
          slots: () => slots,
          selfSlot: () => name,
        },
        () => news,
      )
      return [name, { ...carrier, heard, asks }]
    }),
  )
}

it('what no record tells of is heard in every other process, whoever holds the tenant, and once in each', async () => {
  const { one, two, three } = processes(['one', 'two', 'three'])
  one!.elsewhere(INSTANCE)
  await settle()
  expect([one!.heard, two!.heard, three!.heard]).toEqual([[], ['two:null'], ['three:null']])
  one!.here(INSTANCE)
  expect(one!.heard).toEqual(['one:null'])
})

it('one that is lost on the way fails nothing, is not sent again, and keeps no other from being told', async () => {
  const { one, two, three } = processes(['one', 'two', 'three'])
  two!.withdraw()
  one!.elsewhere(INSTANCE)
  await settle()
  expect([one!.asks, two!.heard, three!.heard]).toEqual([['two', 'three'], [], ['three:null']])
})

it('a process that is alone asks nobody', async () => {
  const { one } = processes(['one'], [])
  one!.elsewhere(INSTANCE)
  await settle()
  expect(one!.asks).toEqual([])
})

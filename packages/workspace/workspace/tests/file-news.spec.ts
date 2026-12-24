import { expect, it } from 'vitest'
import type { FileChange, InstanceId, RelativePath } from '@omne-harness/workspace-contract'
import { createFileNews } from '@omne-harness/workspace'

const [A, B] = ['a', 'b'] as InstanceId[] as [InstanceId, InstanceId]
const CHANGE: FileChange = { files: ['x' as RelativePath], moved: [], by: null }

it('tells each listener of the instance, with what is known of the change', () => {
  const news = createFileNews()
  const heard: unknown[] = []
  const listener = (change: FileChange | null) => void heard.push(change)
  const first = news.subscribe(A, listener)
  const second = news.subscribe(A, listener)
  news.tell({ instance: A, change: CHANGE })
  news.tell({ instance: B, change: null })
  expect(heard).toEqual([CHANGE, CHANGE])
  first()
  first()
  news.tell({ instance: A, change: null })
  expect(heard).toEqual([CHANGE, CHANGE, null])
  second()
  news.tell({ instance: A, change: null })
  expect(heard).toHaveLength(3)
})

it('goes on to the others when one listener fails or leaves while it is told', () => {
  const news = createFileNews()
  const heard: string[] = []
  const leave = news.subscribe(A, () => {
    leave()
    throw new Error('broken')
  })
  news.subscribe(A, () => void heard.push('second'))
  news.tell({ instance: A, change: null })
  news.tell({ instance: A, change: null })
  expect(heard).toEqual(['second', 'second'])
})

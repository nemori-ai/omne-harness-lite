import { Context } from '@deepseek-ai/cordis'
import type { ActionReviewer } from '@omne-harness/authorization'
import { standingOf } from '@omne-harness/dynamis'
import { DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { describe, expect, it } from 'vitest'
import * as entry from '../src/cordis.ts'
import { ACTION_REVIEWER_POINT, actionReviewerKey, actionReviewerPlugin } from '../src/cordis.ts'

const reviewer = (): ActionReviewer => ({
  review: async () => ({ kind: 'reviewing', settled: Promise.resolve() }),
})
const putting = (item: ActionReviewer) => ({
  name: 'putting',
  inject: [actionReviewerKey],
  apply: (ctx: Context) => ctx.actionReviewer.put(item),
})
async function tree() {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(actionReviewerPlugin)
  return root
}

describe('the registration point identity.action-reviewer', () => {
  it('exports the point, its service and the plugin that brings it', () => {
    expect(Object.keys(entry).toSorted()).toEqual([
      'ACTION_REVIEWER_POINT',
      'ActionReviewerService',
      'actionReviewerKey',
      'actionReviewerPlugin',
    ])
  })

  it('has the one who looks for as long as the plugin that put it lives', async () => {
    const root = await tree()
    expect(root.actionReviewer.current()).toBeNull()
    const one = reviewer()
    const fiber = root.plugin(putting(one))
    await fiber.await()
    expect(root.actionReviewer.current()).toBe(one)
    await fiber.dispose()
    expect(root.actionReviewer.current()).toBeNull()
  })

  it('has none while two are there, whichever came first', async () => {
    const root = await tree()
    await root.plugin(putting(reviewer()))
    const other = root.plugin(putting(reviewer()))
    await other.await()
    expect(root.actionReviewer.current()).toBeNull()
    await other.dispose()
    expect(root.actionReviewer.current()).not.toBeNull()
  })

  it('takes none from a tenant: what it answers lets an action through without a person', async () => {
    const root = await tree()
    const standing = standingOf(root.dynamis.registry(), ACTION_REVIEWER_POINT, [])
    expect(standing).toMatchObject({
      kind: 'declared',
      contract: { arity: 'one', scopes: { only: 'deployment', why: 'judges-or-records' } },
    })
  })

  it('has an example that lets nothing through', async () => {
    const root = await tree()
    const standing = standingOf(root.dynamis.registry(), ACTION_REVIEWER_POINT, [])
    const example = standing.kind === 'declared' ? (standing.contract.example ?? '') : ''
    const [first = '{}', , ...file] = example.split('\n')
    const code = `data:text/javascript,${encodeURIComponent(file.join('\n'))}`
    const module = (await import(/* @vite-ignore */ code)) as Record<string, () => ActionReviewer>
    const { export: name } = JSON.parse(first) as { export: string }
    expect(await module[name]?.().review({} as never)).toMatchObject({
      fact: { kind: 'not-reviewed' },
    })
  })
})

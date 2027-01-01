import { Context } from '@deepseek-ai/cordis'
import { standingOf } from '@omne-harness/dynamis'
import { DynamisService, dynamisKey } from '@omne-harness/dynamis-cordis/cordis'
import { TOOL_FILE_COMPARERS_POINT, type FileComparer } from '@omne-harness/tool-contract/provider'
import {
  toolFileComparersKey,
  toolFileComparersPlugin,
  type ToolFileComparersService,
} from '@omne-harness/tool-cordis-contract/cordis'
import { describe, expect, it } from 'vitest'

const comparer = (extension: string): FileComparer => ({
  extension,
  maxBytes: 10,
  meant: 'cells',
  compare: () => Promise.resolve({ kind: 'same' }),
})

const bringing = (name: string, given: FileComparer) => ({
  name,
  inject: [toolFileComparersKey],
  apply(ctx: Context) {
    ctx.toolFileComparers.contribute(given)
  },
})

async function tree() {
  const root = new Context()
  await root.plugin(DynamisService)
  await root.plugin(toolFileComparersPlugin)
  return { root, service: root.get(toolFileComparersKey) as ToolFileComparersService }
}

const tick = () => new Promise<void>(resolve => setTimeout(resolve, 5))

describe('the file comparers on a real Cordis root', () => {
  it('declares the point for the deployment alone', async () => {
    const { root } = await tree()
    expect(standingOf(root.dynamis.registry(), TOOL_FILE_COMPARERS_POINT, [])).toMatchObject({
      kind: 'declared',
      contract: {
        tree: 'server',
        arity: 'keyed-one',
        resolve: 'conflict',
        item: { kind: 'effect' },
        scopes: { only: 'deployment', why: 'judges-or-records' },
      },
    })
  })

  it('lends a comparer while the plugin that brings it lives, and not after', async () => {
    const { root, service } = await tree()
    expect(service.lend('xlsx')).toBeNull()
    const given = comparer('xlsx')
    const fiber = root.plugin(bringing('first', given))
    await fiber.await()
    const lent = service.lend('xlsx')
    expect(lent?.comparer).toBe(given)
    expect(service.lend('docx')).toBeNull()
    lent?.release()
    await fiber.dispose()
    expect(service.lend('xlsx')).toBeNull()
  })

  it('tells who has it when it is withdrawn, and is off only once it is back', async () => {
    const { root, service } = await tree()
    const fiber = root.plugin(bringing('first', comparer('xlsx')))
    await fiber.await()
    const [one, two] = [service.lend('xlsx')!, service.lend('xlsx')!]
    let isOff = false
    const off = fiber.dispose().then(() => (isOff = true))
    await expect.poll(() => one.withdrawn.aborted).toBe(true)
    expect(service.lend('xlsx')).toBeNull()
    one.release()
    one.release()
    await tick()
    expect(isOff).toBe(false)
    two.release()
    await off
    expect(isOff).toBe(true)
  })

  it('lends neither of two for one extension, and the other once one is gone', async () => {
    const { root, service } = await tree()
    const first = root.plugin(bringing('first', comparer('xlsx')))
    const given = comparer('xlsx')
    const second = root.plugin(bringing('second', given))
    await Promise.all([first.await(), second.await()])
    expect(service.lend('xlsx')).toBeNull()
    await first.dispose()
    const lent = service.lend('xlsx')
    expect(lent?.comparer).toBe(given)
    lent?.release()
  })

  it('takes no comparer from a tenant', async () => {
    const { root, service } = await tree()
    const fiber = root.plugin({
      name: 'tenant',
      inject: [dynamisKey],
      apply(ctx: Context) {
        ctx.effect(() =>
          (ctx.get(dynamisKey) as DynamisService).put(() => [
            {
              point: TOOL_FILE_COMPARERS_POINT,
              key: 'xlsx',
              id: '',
              scope: ['tenant', 'alice'],
              rank: 0,
              digest: 'mine',
              item: comparer('xlsx'),
            },
          ]),
        )
      },
    })
    await fiber.await().catch(() => undefined)
    expect(service.lend('xlsx')).toBeNull()
  })

  it.each(['.xlsx', 'XLSX', ''])('takes no %j for an extension', async extension => {
    const { service } = await tree()
    expect(() => service.contribute(comparer(extension))).toThrow(TypeError)
  })
})

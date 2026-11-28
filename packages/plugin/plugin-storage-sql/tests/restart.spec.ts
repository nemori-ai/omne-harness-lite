// @module-tag slow
// Data written before the storage closes is read again after it opens on the same directory.
import { expect, it } from 'vitest'
import { openPluginWorld, temporaryRoot } from './world.ts'

it(
  'a value and bytes written before a restart are there after it, for that plugin and tenant only',
  { tags: ['slow'] },
  async () => {
    const root = temporaryRoot()
    const first = await openPluginWorld(root)
    await first.data.put('a', 'notes', 'k', { kept: true })
    await first.data.write('a', 'notes', 'b', Uint8Array.from([4, 5, 6]), false)
    await first.close()
    const second = await openPluginWorld(root)
    try {
      expect(await second.data.get('a', 'notes', 'k')).toEqual({
        ok: { found: true, value: { kept: true } },
      })
      expect(await second.data.read('a', 'notes', 'b', { offset: 0, length: 10 })).toEqual({
        ok: { found: true, data: Buffer.from([4, 5, 6]), bytes: 3, next: null },
      })
      expect(await second.data.get('b', 'notes', 'k')).toEqual({ ok: { found: false } })
      expect(await second.data.get('a', 'other', 'k')).toEqual({ ok: { found: false } })
    } finally {
      await second.close()
    }
  },
)

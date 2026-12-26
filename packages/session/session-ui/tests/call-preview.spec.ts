import { expect, it } from 'vitest'
import { callPreview } from '../src/model/call-preview.ts'

it('写命令与它拿到的头一段文字，一行，不重复意图；还没写全时写到哪算哪', () => {
  const read = { command: 'read', intent: '看购物车', params: { path: 'src/cart.ts', limit: 40 } }
  expect(callPreview(read)).toBe('read src/cart.ts')
  expect(callPreview({ command: 'execute', params: { script: '\npnpm test\nls' } })).toBe(
    'execute pnpm test',
  )
  expect(callPreview({ intent: '查', query: '优惠券' })).toBe('优惠券')
  expect(callPreview({ command: 'help' })).toBe('help')
  expect(callPreview({ command: 'patch', params: { edits: [] } })).toBe('patch')
  expect(callPreview(null)).toBe('')
  expect([...callPreview({ path: '字'.repeat(300) })]).toHaveLength(120)
})

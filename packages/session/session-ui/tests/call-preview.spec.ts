import { expect, it } from 'vitest'
import { callPreview } from '../src/model/call-preview.ts'

const said = (args: Parameters<typeof callPreview>[0]) => {
  const { lead, place, name } = callPreview(args)
  return [lead, place + name].filter(part => part !== '').join(' ')
}

it('写命令与它拿到的头一段文字，一行，不重复意图；还没写全时写到哪算哪', () => {
  const read = { command: 'read', intent: '看购物车', params: { path: 'src/cart.ts', limit: 40 } }
  expect(said(read)).toBe('read src/cart.ts')
  expect(said({ command: 'execute', params: { script: '\npnpm test\nls' } })).toBe(
    'execute pnpm test',
  )
  expect(said({ intent: '查', query: '优惠券' })).toBe('优惠券')
  expect(said({ command: 'help' })).toBe('help')
  expect(said({ command: 'patch', params: { edits: [] } })).toBe('patch')
  expect(said(null)).toBe('')
  expect([...said({ query: '字'.repeat(300) })]).toHaveLength(120)
})

it('一长串编号不当成话来写：有别的文字写别的，只有编号就截短', () => {
  const session = '7a0926ca7443bd7c0fcc68cd21948c63b35128a88e0a4a44f7a061bd3834637d'
  expect(said({ command: 'search', params: { session, text: '触发线改成几成' } })).toBe(
    'search 触发线改成几成',
  )
  expect(said({ command: 'read', params: { session, at: '205' } })).toBe('read 205')
  expect(said({ command: 'read', params: { session } })).toBe('read 7a0926ca…')
})

it('给了路径就写路径，不论它写在第几个；文件名单放一份，窄的时候先截前面的目录', () => {
  const written = { command: 'write', params: { text: '第一行\n第二行', path: 'src/deep/cart.ts' } }
  expect(callPreview(written)).toEqual({
    lead: 'write',
    place: 'src/deep/',
    name: 'cart.ts',
    whole: 'src/deep/cart.ts',
  })
  expect(callPreview({ path: 'C:\\shop\\cart.ts' })).toMatchObject({ name: 'cart.ts' })
  expect(callPreview({ path: 'src/' })).toMatchObject({ place: '', name: 'src/' })
  expect(callPreview({ path: '.' })).toMatchObject({ place: '', name: '.' })
  const long = `src/${'很'.repeat(40)}长的名字.spec.ts`
  const { place, name } = callPreview({ path: long })
  expect([place + name, [...name].length]).toEqual([long, 22])
  expect(callPreview({ command: 'execute', params: { script: 'cat src/a.ts' } })).toEqual({
    lead: 'execute cat src/a.ts',
    place: '',
    name: '',
    whole: null,
  })
})

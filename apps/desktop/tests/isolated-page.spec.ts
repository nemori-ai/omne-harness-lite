import { describe, expect, it } from 'vitest'
import { answerIsolated, isIsolatedHost, isolatedAddress } from '../src/shared/isolated-page.ts'

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'

const noFont = (): Promise<Response> => Promise.reject(new Error('asked for a typeface'))

describe('隔离页的地址', () => {
  it('浏览器里在同一个端口上另给一个主机名，桌面应用里另给一个协议', () => {
    expect(isolatedAddress({ protocol: 'http:', port: '5173' }, ID)).toBe(
      `http://d-${ID}.localhost:5173/`,
    )
    expect(isolatedAddress({ protocol: 'https:', port: '' }, ID)).toBe(`https://d-${ID}.localhost/`)
    expect(isolatedAddress({ protocol: 'app:', port: '' }, ID)).toBe(`omne-isolated://d-${ID}/`)
  })

  it.each([
    [`d-${ID}.localhost:5173`, true],
    [`d-${ID}.localhost`, true],
    ['localhost:5173', false],
    ['d-1.localhost:5173', false],
    [`d-${ID}.localhost.evil.example`, false],
    [`x.d-${ID}.localhost`, false],
    [`d-${ID}.example`, false],
  ])('主机名 %s 算不算隔离页：%s', (host, expected) => {
    expect(isIsolatedHost(host)).toBe(expected)
  })
})

describe('隔离页的主机答什么', () => {
  const policyOf = async (path: string) =>
    (await answerIsolated('GET', path, noFont)).headers.get('content-security-policy')!

  it('外层只能装自己主机上的页，里层没有自己的来源，脚本连不了明文地址', async () => {
    expect(await policyOf('/')).toContain("frame-src 'self'")
    expect(await policyOf('/outer.js')).toContain("frame-src 'self'")
    const inner = await policyOf('/inner')
    expect(inner).toContain('sandbox allow-scripts;')
    expect(inner).toContain('connect-src https: wss:;')
    expect(inner).not.toMatch(/http:|allow-same-origin|allow-popups|allow-top/)
  })

  it('别的路径与别的方法都不答，也不去问应用', async () => {
    for (const path of ['/bridge/events', '/index.html', '/assets/app.js', '/assets/../x.woff2'])
      expect((await answerIsolated('GET', path, noFont)).status).toBe(404)
    expect((await answerIsolated('POST', '/', noFont)).status).toBe(405)
  })

  it('字体取应用的，去掉应用答复上的别的头', async () => {
    const asked: string[] = []
    const answer = await answerIsolated('GET', '/assets/inter-abc.woff2', async path => {
      asked.push(path)
      return new Response('face', { headers: { 'set-cookie': 'a=b', 'x-other': '1' } })
    })
    expect(asked).toEqual(['/assets/inter-abc.woff2'])
    expect(await answer.text()).toBe('face')
    expect(Object.fromEntries(answer.headers)).toEqual({
      'content-type': 'font/woff2',
      'access-control-allow-origin': '*',
      'cache-control': 'no-store',
    })
  })

  it('应用没有的字体答没有', async () => {
    const missing = async () => new Response('the page of the application', { status: 404 })
    const answer = await answerIsolated('GET', '/assets/gone.woff2', missing)
    expect([answer.status, await answer.text()]).toEqual([404, 'not found'])
  })
})

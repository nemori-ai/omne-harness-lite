import type { Toast } from '@omne-harness/shell-contract'
import { describe, expect, it } from 'vitest'
import {
  createPageAskStore,
  PAGE_ASK_NOTE,
  pageBusy,
  tellPageVersion,
} from '../src/page/shell/page-version.ts'
import { pageNoticeText, type PageNotice } from '../src/shared/page-version.ts'

function page(notice: PageNotice | null, options: { signedIn?: boolean; roomAfter?: number } = {}) {
  const calls: string[] = []
  const gate: string[] = []
  let said: { toast: Toast } | undefined
  let shows = 0
  const fetcher = (async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${url}`)
    return new Response(JSON.stringify({ version: 'builtin', notice }), {
      headers: { 'content-type': 'application/json' },
    })
  }) as typeof fetch
  const result = tellPageVersion({
    signedIn: () => options.signedIn ?? true,
    gate: text => void gate.push(text),
    told: {
      show(_owner, toast) {
        shows += 1
        if (shows > (options.roomAfter ?? 0)) said = { toast }
      },
      said: () => said,
    },
    fetcher,
    wait: async () => undefined,
  })
  return { result, calls, gate, said: () => said }
}

describe('页面把版本的事告诉人', () => {
  const fell: PageNotice = { kind: 'fell', from: 'page-2', to: 'builtin', falls: 3 }

  it('登录着：写成一张告知笺，人看得到了才答主进程「说过了」', async () => {
    const run = page(fell)
    expect(await run.result).toBe('told')
    expect(run.said()?.toast).toEqual({
      id: 'page-version',
      tone: 'attention',
      title: '新的一版界面起不来',
      body: '已退回上一版',
    })
    expect(run.calls).toEqual(['GET /device/page-version', 'POST /device/page-version/told'])
  })

  it('这时没有地方写告知笺：等有了再写，写上之前不答「说过了」；一直没有就不答', async () => {
    const later = page(fell, { roomAfter: 3 })
    expect(await later.result).toBe('told')
    expect(later.calls.at(-1)).toBe('POST /device/page-version/told')
    const never = page(fell, { roomAfter: 1000 })
    expect(await never.result).toBe('no-room')
    expect(never.calls).toEqual(['GET /device/page-version'])
  })

  it('没登录：写在登录入口的那一行', async () => {
    const run = page({ kind: 'switched', to: 'page-4a5b6c7d8e9f' }, { signedIn: false })
    expect(await run.result).toBe('told')
    expect(run.gate).toEqual(['界面换成了新的一版'])
  })

  it('没有要说的，或答的不是这个地址该答的：什么都不写', async () => {
    const run = page(null)
    expect(await run.result).toBe('nothing')
    expect(run.calls).toEqual(['GET /device/page-version'])
    const html = (async () =>
      new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } })) as typeof fetch
    const browser = tellPageVersion({
      signedIn: () => true,
      gate() {},
      told: { show() {}, said: () => undefined },
      fetcher: html,
    })
    expect(await browser).toBe('nothing')
  })

  it('每一种要说的事各有一句，短到告知笺的两行写得下：出了什么事，现在用的是哪一版；不写版本的摘要，不认得的原因只进日志', () => {
    const texts = (
      [
        { kind: 'switched', to: 'page-4a5b6c7d8e9f' },
        { kind: 'fell', from: 'page-4a5b6c7d8e9f', to: 'page-0a1b2c3d4e5f', falls: 3 },
        { kind: 'fell', from: 'page-4a5b6c7d8e9f', to: 'builtin', falls: 3 },
        { kind: 'unusable', from: 'page-4a5b6c7d8e9f', reason: 'digest-mismatch' },
        { kind: 'refused', reason: 'not-mounted', version: 'page-4a5b6c7d8e9f' },
        { kind: 'refused', reason: 'signature-invalid' },
        { kind: 'back', from: '0.3.0-4a5b6c7d8e9f', to: '0.2.0-0a1b2c3d4e5f' },
        { kind: 'switched', to: '0.2.0-0a1b2c3d4e5f' },
        { kind: 'refused', reason: 'ENOENT: no such file, open /tmp/page/manifest.json' },
      ] as const
    ).map(notice => {
      const { title, body } = pageNoticeText(notice)
      return body === undefined ? title : `${title}：${body}`
    })
    expect(texts).toEqual([
      '界面换成了新的一版',
      '新的一版界面起不来：已退回上一版',
      '新的一版界面起不来：已退回上一版',
      '这次用自带的界面：文件缺了或被改过',
      '新的一版没装上：打开时起不来',
      '新的一版没装上：签名不可信',
      '回到了上一版：刚才那一版不会再换上',
      '界面换成了新的一版',
      '新的一版没装上',
    ])
    // Two lines of the note at home are about seventeen full-width characters; a Latin one takes half of one.
    const wide = (text: string): number =>
      [...text].reduce((sum, char) => sum + (char.charCodeAt(0) < 128 ? 0.5 : 1), 0)
    for (const text of texts) expect(wide(text), text).toBeLessThanOrEqual(17)
  })
})

describe('问人换不换界面', () => {
  const ask: PageNotice = {
    kind: 'ask',
    version: '0.2.0',
    note: '侧栏能放到右边',
    publisher: 'omne release',
    time: '2026-11-29T12:00:00.000Z',
    commit: 'b016c19dc',
  }

  it('登录着：写成一张问换不换的告知笺，问题留给人点开时用', async () => {
    const calls: string[] = []
    const asking = createPageAskStore()
    let said: { toast: Toast } | undefined
    const result = await tellPageVersion({
      signedIn: () => true,
      gate() {},
      asking,
      told: { show: (_owner, toast) => void (said = { toast }), said: () => said },
      fetcher: (async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${url}`)
        return new Response(JSON.stringify({ version: 'builtin', notice: ask }), {
          headers: { 'content-type': 'application/json' },
        })
      }) as typeof fetch,
      wait: async () => undefined,
    })
    expect(result).toBe('told')
    expect(said?.toast).toEqual({
      id: PAGE_ASK_NOTE,
      tone: 'info',
      title: '界面有新的一版',
      body: '侧栏能放到右边',
    })
    expect(asking.get()).toEqual(ask)
    expect(calls).toEqual(['GET /device/page-version', 'POST /device/page-version/told'])
  })

  it('没登录：不问，也不答「说过了」，等下一次', async () => {
    const calls: string[] = []
    const asking = createPageAskStore()
    const result = await tellPageVersion({
      signedIn: () => false,
      gate: () => void calls.push('gate'),
      asking,
      told: { show() {}, said: () => undefined },
      fetcher: (async (url: string, init?: RequestInit) => {
        calls.push(`${init?.method ?? 'GET'} ${url}`)
        return new Response(JSON.stringify({ version: 'builtin', notice: ask }), {
          headers: { 'content-type': 'application/json' },
        })
      }) as typeof fetch,
    })
    expect(result).toBe('nothing')
    expect(asking.get()).toBeUndefined()
    expect(calls).toEqual(['GET /device/page-version'])
  })
})

describe('页面忙不忙：在跑的一轮或没发出的字', () => {
  const figure = (doing: 'idle' | 'writing') => ({ merged: () => ({ doing, waiting: 0 }) })
  const page = (...fields: Array<{ value?: string; textContent?: string }>) => ({
    querySelectorAll: () => fields as unknown as NodeListOf<HTMLElement>,
  })

  it('闲着、没有写了没发的字：不忙', () => {
    expect(pageBusy(figure('idle'), page({ value: '' }, { textContent: '  ' }))).toBe(false)
  })

  it('有一轮在跑，或输入框里有字：忙', () => {
    expect(pageBusy(figure('writing'), page())).toBe(true)
    expect(pageBusy(figure('idle'), page({ value: '还没发出的一句' }))).toBe(true)
    expect(pageBusy(figure('idle'), page({ textContent: '写在编辑区里' }))).toBe(true)
  })
})

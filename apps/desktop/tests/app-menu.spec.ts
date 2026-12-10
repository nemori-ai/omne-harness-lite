import { describe, expect, it } from 'vitest'
import { appMenuTemplate, type MenuLine } from '../src/main/app-menu.ts'

const labels = (items: readonly MenuLine[]): unknown[] =>
  items.map(item =>
    item.type === 'separator'
      ? '—'
      : Array.isArray(item.submenu)
        ? { [item.label ?? '']: labels(item.submenu) }
        : item.label,
  )

const menu = (platform: NodeJS.Platform, release: boolean) =>
  appMenuTemplate({ platform, release, appName: 'Omne', pageBack: () => undefined })

describe('the application menu', () => {
  it('on macOS in the release: every label in Chinese, no tools for developers', () => {
    expect(labels(menu('darwin', true))).toEqual([
      {
        Omne: [
          '关于 Omne',
          '—',
          '服务',
          '—',
          '隐藏 Omne',
          '隐藏其他',
          '全部显示',
          '—',
          '退出 Omne',
        ],
      },
      { 文件: ['关闭窗口'] },
      { 编辑: ['撤销', '重做', '—', '剪切', '拷贝', '粘贴', '粘贴并匹配样式', '删除', '全选'] },
      { 视图: ['重新载入', '回到上一版界面', '—', '全屏'] },
      { 窗口: ['最小化', '缩放', '—', '前置全部窗口'] },
    ])
  })

  it('outside the release the view menu has the tools for developers; elsewhere than macOS there is no application menu', () => {
    expect(labels(menu('linux', false))).toEqual([
      { 文件: ['退出'] },
      { 编辑: ['撤销', '重做', '—', '剪切', '拷贝', '粘贴', '删除', '全选'] },
      { 视图: ['重新载入', '强制重新载入', '开发者工具', '回到上一版界面', '—', '全屏'] },
      { 窗口: ['最小化', '关闭'] },
    ])
  })

  it('going back to the previous interface starts unavailable and runs what it is given', () => {
    let ran = 0
    const view = appMenuTemplate({
      platform: 'darwin',
      release: true,
      appName: 'Omne',
      pageBack: () => void (ran += 1),
    }).find(item => item.label === '视图')
    const back = view?.submenu?.find(item => item.id === 'page-back')
    expect(back?.enabled).toBe(false)
    back?.click?.()
    expect(ran).toBe(1)
  })
  describe('what is lent to be watched', () => {
    const acted: string[] = []
    const lent = (observing: NonNullable<Parameters<typeof appMenuTemplate>[0]['observing']>) =>
      appMenuTemplate({
        platform: 'darwin',
        release: true,
        appName: 'Omne',
        pageBack: () => undefined,
        observing,
        observe: (lend, act) => void acted.push(`${lend} ${act}`),
      })
    const titles = (items: readonly MenuLine[]) => items.map(item => item.label)

    it('with nothing lent the menu has no such group', () => {
      expect(titles(lent([]))).toEqual(['Omne', '文件', '编辑', '视图', '窗口'])
      expect(titles(menu('darwin', true))).toEqual(['Omne', '文件', '编辑', '视图', '窗口'])
    })

    it('each lent window is a line with the two things only the person does to it', () => {
      const group = lent([
        { lend: 'lend-1', app: 'Editor', title: 'notes.txt', look: 'watching' },
        { lend: 'lend-2', app: 'Terminal', title: '', look: 'paused' },
      ]).find(item => item.label === '观测')
      expect(labels(group?.submenu ?? [])).toEqual([
        { 'Editor · notes.txt': ['先别看', '不看了'] },
        { Terminal: ['接着看', '不看了'] },
        '—',
        '全都不看了',
      ])
    })

    it('the lines act on their own lend; the last line takes every one back', () => {
      const group = lent([
        { lend: 'lend-1', app: 'Editor', title: 'notes.txt', look: 'watching' },
        { lend: 'lend-2', app: 'Terminal', title: '', look: 'paused' },
      ]).find(item => item.label === '观测')
      const [first, second, , all] = group?.submenu ?? []
      first?.submenu?.[0]?.click?.()
      second?.submenu?.[0]?.click?.()
      second?.submenu?.[1]?.click?.()
      all?.click?.()
      expect(acted).toEqual([
        'lend-1 pause',
        'lend-2 resume',
        'lend-2 take-back',
        'lend-1 take-back',
        'lend-2 take-back',
      ])
    })

    it('one lent window needs no line for all of them', () => {
      const group = lent([{ lend: 'lend-1', app: 'Editor', title: 'Editor', look: 'watching' }])
      expect(labels(group.find(item => item.label === '观测')?.submenu ?? [])).toEqual([
        { Editor: ['先别看', '不看了'] },
      ])
    })
  })
})

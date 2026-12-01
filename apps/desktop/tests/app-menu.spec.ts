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
})

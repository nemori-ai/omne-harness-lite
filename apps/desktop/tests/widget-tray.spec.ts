import { describe, expect, it } from 'vitest'
import { EMPTY_TRAY, inkDot, trayMenu, trayReport } from '../src/main/widget-tray.ts'

describe('the menu of the menu bar item', () => {
  it('has only the main window and quitting when nobody is signed in', () => {
    expect(trayMenu(EMPTY_TRAY)).toEqual([
      { kind: 'main', label: '打开主窗口' },
      { kind: 'quit', label: '退出 Omne' },
    ])
  })

  it('has a checked row per widget, a grey row for a key not registered, then a line', () => {
    expect(
      trayMenu({
        title: '专注',
        rows: [
          { key: 'clock.face', title: '番茄钟', open: true },
          { key: 'todo.list', title: '待办', open: false },
        ],
        refused: ['Ctrl+Alt+Space'],
      }),
    ).toEqual([
      { kind: 'row', key: 'clock.face', label: '番茄钟', checked: true },
      { kind: 'row', key: 'todo.list', label: '待办', checked: false },
      { kind: 'refused', label: '⌃⌥Space 被别的应用占着，按了唤不出小组件' },
      { kind: 'separator' },
      { kind: 'main', label: '打开主窗口' },
      { kind: 'quit', label: '退出 Omne' },
    ])
  })
})

describe('what the host page reports', () => {
  it('cuts the title to 24 characters, counting a character as one however it is written', () => {
    expect(trayReport({ title: '一'.repeat(30), rows: [] })?.title).toBe('一'.repeat(24))
    expect(trayReport({ title: '😀'.repeat(30), rows: [] })?.title).toBe('😀'.repeat(24))
  })

  it('reads nothing that is not a title and rows of key, title and open', () => {
    expect(trayReport(null)).toBeUndefined()
    expect(trayReport({ title: '', rows: [{ key: 'a', title: 'A' }] })).toBeUndefined()
    expect(
      trayReport({
        title: '',
        rows: Array.from({ length: 51 }, () => ({ key: 'a', title: 'A', open: true })),
      }),
    ).toBeUndefined()
    expect(
      trayReport({ title: '', rows: [{ key: 'a', title: 'A', open: true, extra: 1 }] }),
    ).toEqual({
      title: '',
      rows: [{ key: 'a', title: 'A', open: true }],
    })
  })
})

describe('the ink dot of the menu bar item', () => {
  it('is black, solid at its centre and clear at its corners', () => {
    const dot = inkDot(32)
    const alpha = (x: number, y: number) => dot[(y * 32 + x) * 4 + 3]
    expect(dot.length).toBe(32 * 32 * 4)
    expect(alpha(16, 16)).toBe(255)
    expect(alpha(0, 0)).toBe(0)
    expect(Math.max(...dot.filter((_value, index) => index % 4 !== 3))).toBe(0)
  })
})

import type { ComputerWayOff } from '@omne-harness/computer-protocol'

const WHERE: Readonly<Record<string, string>> = {
  page: '在网页内容里',
  swiftui: '在新式界面里',
  picture: '按画面上的位置',
  native: '在普通界面里',
}
const DOES: Readonly<Record<string, string>> = {
  click: '点按',
  type: '打字',
  key: '按键',
  pick: '选菜单项',
  set: '拨动数值与开关',
  select: '选中文字',
  rows: '多选几行',
  action: '用界面自带的动作',
  menu: '用菜单栏',
  scroll: '滚动',
  window: '摆放窗口',
  hover: '指针停留',
  drag: '拖动',
  file: '把文件交给开着的应用',
  wake: '动手之前先叫醒应用',
}
/** They are of the application as a whole, whatever its windows are made of. */
const OF_ALL: ReadonlySet<string> = new Set(['file', 'wake'])

/** A way as the person would say it; one this page does not know by the name it has. */
export function wordsOf({ way }: Pick<ComputerWayOff, 'way'>): string {
  const [cell = '', ...control] = way.split(' · ')
  const [where = '', does = ''] = cell.split(' ')
  const words = DOES[does]
  if (words === undefined) return way
  if (OF_ALL.has(does)) return words
  const all = `${WHERE[where] ?? '在界面里'}${words}`
  return control.length === 0 ? all : `${all}：${control.join(' › ')}`
}

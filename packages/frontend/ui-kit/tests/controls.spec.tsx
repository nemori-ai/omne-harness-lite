// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { useState } from 'react'
import { afterEach, beforeAll, expect, it, vi } from 'vitest'
import {
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Field,
  FilePicker,
  Input,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  RadioGroup,
  RadioGroupItem,
  Section,
  Segmented,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Sheet,
  SheetBody,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  Textarea,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../src/index.ts'

beforeAll(() => {
  Object.assign(Element.prototype, {
    hasPointerCapture: () => false,
    releasePointerCapture: () => undefined,
    setPointerCapture: () => undefined,
    scrollIntoView: () => undefined,
  })
})

afterEach(() => {
  cleanup()
  delete document.documentElement.dataset['theme']
})

const VARIANTS = [
  'default',
  'destructive',
  'outline',
  'field',
  'secondary',
  'ghost',
  'link',
] as const
const SIZES = ['compact', 'default', 'large', 'touch', 'icon', 'icon-compact'] as const

it.each(VARIANTS)('Button variant %s renders a named button and reports a click', variant => {
  const onClick = vi.fn()
  render(
    <Button variant={variant} onClick={onClick}>
      保存
    </Button>,
  )
  const button = screen.getByRole('button', { name: '保存' })
  expect(button.getAttribute('data-variant')).toBe(variant)
  expect(button.getAttribute('data-control')).toBe(variant === 'link' ? 'link' : 'button')
  expect(button.getAttribute('type')).toBe('button')
  fireEvent.click(button)
  expect(onClick).toHaveBeenCalledTimes(1)
})

it.each(SIZES)('Button size %s is written on the element', size => {
  render(<Button size={size}>大小</Button>)
  expect(screen.getByRole('button', { name: '大小' }).getAttribute('data-size')).toBe(size)
})

it('Button does not fire while disabled, and asChild keeps the control marks on the child', () => {
  const onClick = vi.fn()
  const { rerender } = render(
    <Button disabled onClick={onClick}>
      停用
    </Button>,
  )
  const button = screen.getByRole('button', { name: '停用' })
  expect((button as HTMLButtonElement).disabled).toBe(true)
  fireEvent.click(button)
  expect(onClick).not.toHaveBeenCalled()
  rerender(
    <Button asChild variant="link">
      <a href="/x">去看看</a>
    </Button>,
  )
  const link = screen.getByRole('link', { name: '去看看' })
  expect(link.getAttribute('data-control')).toBe('link')
})

it('Input is a labelled textbox that reports typing', () => {
  const onChange = vi.fn()
  render(
    <>
      <Label htmlFor="name">名称</Label>
      <Input id="name" onChange={onChange} />
    </>,
  )
  const input = screen.getByLabelText('名称')
  expect(input.getAttribute('data-control')).toBe('field')
  fireEvent.change(input, { target: { value: 'abc' } })
  expect(onChange).toHaveBeenCalledTimes(1)
  expect((input as HTMLInputElement).value).toBe('abc')
})

it('Input as a line is the same field: one line under it, no box, the line taking the focus colour', () => {
  render(<Input aria-label="查找" variant="line" />)
  const input = screen.getByRole('textbox', { name: '查找' })
  expect(input.getAttribute('data-control')).toBe('field')
  expect(input.dataset['variant']).toBe('line')
  expect(input.className.split(' ')).toEqual(
    expect.arrayContaining(['border-b', 'focus-visible:border-line-focus']),
  )
  expect(input.className).not.toMatch(/(^| )(rounded-control|border|bg-surface-field)( |$)/u)
})

it('a box Input and a Textarea draw no ring: on focus their own line takes the focus colour (K3)', () => {
  render(
    <>
      <Input aria-label="时区" />
      <Textarea aria-label="正文" />
    </>,
  )
  for (const name of ['时区', '正文']) {
    const field = screen.getByRole('textbox', { name })
    expect(field.className.split(' ')).toEqual(
      expect.arrayContaining(['border', 'focus-visible:border-line-focus']),
    )
  }
  const base = readFileSync(join(import.meta.dirname, '../src/styles/base.css'), 'utf8')
  expect(base).toMatch(
    /\[data-slot='input'\]:focus-visible,\s*\[data-slot='textarea'\]:focus-visible \{\s*outline: none;/u,
  )
})

it('Textarea is a labelled multi-line field that reports typing', () => {
  const onChange = vi.fn()
  render(<Textarea aria-label="备注" onChange={onChange} />)
  const area = screen.getByRole('textbox', { name: '备注' })
  expect(area.tagName).toBe('TEXTAREA')
  expect(area.getAttribute('data-control')).toBe('field')
  fireEvent.change(area, { target: { value: 'x' } })
  expect(onChange).toHaveBeenCalledTimes(1)
})

it('Label names the control it points at', () => {
  render(
    <>
      <Label htmlFor="a">甲</Label>
      <input id="a" />
    </>,
  )
  expect(screen.getByLabelText('甲').tagName).toBe('INPUT')
})

it('Checkbox toggles its checked state and reports it', () => {
  const onCheckedChange = vi.fn()
  render(<Checkbox aria-label="同意" onCheckedChange={onCheckedChange} />)
  const box = screen.getByRole('checkbox', { name: '同意' })
  expect(box.getAttribute('data-control')).toBe('choice')
  expect(box.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(box)
  expect(onCheckedChange).toHaveBeenCalledWith(true)
  expect(box.getAttribute('aria-checked')).toBe('true')
})

it('RadioGroup selects one item and reports its value', () => {
  const onValueChange = vi.fn()
  render(
    <RadioGroup defaultValue="a" onValueChange={onValueChange} aria-label="选择">
      <RadioGroupItem value="a" aria-label="甲" />
      <RadioGroupItem value="b" aria-label="乙" />
    </RadioGroup>,
  )
  expect(screen.getByRole('radiogroup', { name: '选择' })).toBeTruthy()
  expect(screen.getByRole('radio', { name: '甲' }).getAttribute('data-control')).toBe('choice')
  expect(screen.getByRole('radio', { name: '甲' }).getAttribute('aria-checked')).toBe('true')
  fireEvent.click(screen.getByRole('radio', { name: '乙' }))
  expect(onValueChange).toHaveBeenCalledWith('b')
  expect(screen.getByRole('radio', { name: '乙' }).getAttribute('aria-checked')).toBe('true')
})

it('Switch toggles and reports the new state', () => {
  const onCheckedChange = vi.fn()
  render(<Switch aria-label="自动保存" onCheckedChange={onCheckedChange} />)
  const toggle = screen.getByRole('switch', { name: '自动保存' })
  expect(toggle.getAttribute('data-control')).toBe('choice')
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  fireEvent.click(toggle)
  expect(onCheckedChange).toHaveBeenCalledWith(true)
  expect(toggle.getAttribute('aria-checked')).toBe('true')
})

it('Segmented marks the chosen segment and reports another choice', () => {
  const onValueChange = vi.fn()
  render(
    <Segmented
      label="视图"
      value="list"
      onValueChange={onValueChange}
      options={[
        { value: 'list', label: '列表' },
        { value: 'grid', label: '网格' },
      ]}
    />,
  )
  expect(screen.getByRole('group', { name: '视图' })).toBeTruthy()
  expect(screen.getByRole('button', { name: '列表' }).getAttribute('aria-pressed')).toBe('true')
  expect(screen.getByRole('button', { name: '网格' }).getAttribute('aria-pressed')).toBe('false')
  fireEvent.click(screen.getByRole('button', { name: '网格' }))
  expect(onValueChange).toHaveBeenCalledWith('grid')
})

it('Segmented shows the hint of a segment while it has the focus', async () => {
  fireEvent.keyDown(window, { key: 'Tab' })
  render(
    <Segmented
      label="权限"
      value="ask"
      onValueChange={() => undefined}
      options={[
        { value: 'ask', label: '询问', hint: '每次调用前问人。' },
        { value: 'auto', label: '自动' },
      ]}
    />,
  )
  const asked = screen.getByRole('button', { name: '询问' })
  await act(async () => asked.focus())
  expect((await screen.findByRole('tooltip')).textContent).toBe('每次调用前问人。')
  expect(screen.getByRole('button', { name: '自动' }).getAttribute('aria-pressed')).toBe('false')
})

it('Segmented is one Tab stop, on the chosen segment; the arrows, Home and End choose and move the focus with the choice', () => {
  function Held() {
    const [value, setValue] = useState('list')
    return (
      <Segmented
        label="视图"
        value={value}
        onValueChange={setValue}
        options={[
          { value: 'list', label: '列表' },
          { value: 'grid', label: '网格' },
          { value: 'board', label: '看板' },
        ]}
      />
    )
  }
  render(<Held />)
  const segment = (name: string) => screen.getByRole('button', { name })
  expect(['列表', '网格', '看板'].map(name => segment(name).tabIndex)).toEqual([0, -1, -1])
  act(() => segment('列表').focus())
  fireEvent.keyDown(segment('列表'), { key: 'ArrowRight' })
  expect(segment('网格').getAttribute('aria-pressed')).toBe('true')
  expect(document.activeElement).toBe(segment('网格'))
  expect(['列表', '网格', '看板'].map(name => segment(name).tabIndex)).toEqual([-1, 0, -1])
  fireEvent.keyDown(segment('网格'), { key: 'End' })
  expect(document.activeElement).toBe(segment('看板'))
  fireEvent.keyDown(segment('看板'), { key: 'ArrowRight' })
  expect(segment('列表').getAttribute('aria-pressed')).toBe('true')
  fireEvent.keyDown(segment('列表'), { key: 'ArrowLeft' })
  expect(document.activeElement).toBe(segment('看板'))
})

it('Table renders rows and cells as table elements; a header row names the columns', () => {
  render(
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>名称</TableHead>
          <TableHead>值</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        <TableRow>
          <TableCell>名称</TableCell>
          <TableCell>值</TableCell>
        </TableRow>
      </TableBody>
    </Table>,
  )
  expect(screen.getByRole('table')).toBeTruthy()
  expect(screen.getAllByRole('cell').map(cell => cell.textContent)).toEqual(['名称', '值'])
  expect(screen.getAllByRole('columnheader').map(head => head.textContent)).toEqual(['名称', '值'])
})

it('Tooltip shows its text when its trigger takes focus and names it as a tooltip', async () => {
  render(
    <TooltipProvider delayDuration={0}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button">提示</button>
        </TooltipTrigger>
        <TooltipContent>这是说明</TooltipContent>
      </Tooltip>
    </TooltipProvider>,
  )
  expect(screen.queryByRole('tooltip')).toBeNull()
  await act(async () => {
    screen.getByRole('button', { name: '提示' }).focus()
  })
  expect((await screen.findByRole('tooltip')).textContent).toContain('这是说明')
  expect(document.querySelector('[data-slot="tooltip-content"]')?.textContent).toContain('这是说明')
})

it('Tooltip stays shut when its trigger is given the focus back without a shown ring (a menu closed by the pointer)', async () => {
  const matches = Element.prototype.matches
  const spy = vi.spyOn(Element.prototype, 'matches').mockImplementation(function (
    this: Element,
    selector: string,
  ) {
    return selector === ':focus-visible' ? false : matches.call(this, selector)
  })
  render(
    <TooltipProvider delayDuration={0}>
      <Tooltip>
        <TooltipTrigger asChild>
          <button type="button">提示</button>
        </TooltipTrigger>
        <TooltipContent>这是说明</TooltipContent>
      </Tooltip>
    </TooltipProvider>,
  )
  await act(async () => {
    screen.getByRole('button', { name: '提示' }).focus()
    await new Promise(resolve => setTimeout(resolve, 20))
  })
  expect(screen.queryByRole('tooltip')).toBeNull()
  spy.mockRestore()
})

it('Popover opens from its trigger and closes on a second press', async () => {
  render(
    <Popover>
      <PopoverTrigger asChild>
        <button type="button">更多</button>
      </PopoverTrigger>
      <PopoverContent>面板内容</PopoverContent>
    </Popover>,
  )
  const trigger = screen.getByRole('button', { name: '更多' })
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(trigger)
  expect((await screen.findByText('面板内容')).getAttribute('data-slot')).toBe('popover-content')
  expect(trigger.getAttribute('aria-expanded')).toBe('true')
  fireEvent.click(trigger)
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
})

it('Select opens by keyboard and reports the chosen item', async () => {
  const onValueChange = vi.fn()
  render(
    <Select onValueChange={onValueChange}>
      <SelectTrigger aria-label="颜色">
        <SelectValue placeholder="请选择" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="red">红</SelectItem>
        <SelectItem value="blue">蓝</SelectItem>
      </SelectContent>
    </Select>,
  )
  const trigger = screen.getByRole('combobox', { name: '颜色' })
  expect(trigger.getAttribute('data-control')).toBe('field')
  expect(trigger.getAttribute('aria-expanded')).toBe('false')
  fireEvent.keyDown(trigger, { key: 'Enter' })
  const blue = await screen.findByRole('option', { name: '蓝' })
  fireEvent.click(blue)
  expect(onValueChange).toHaveBeenCalledWith('blue')
})

it('Select draws its options as the menus draw a chosen row: the same row, the tick before the words', async () => {
  render(
    <Select value="blue">
      <SelectTrigger aria-label="颜色">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="red">红</SelectItem>
        <SelectItem value="blue">蓝</SelectItem>
      </SelectContent>
    </Select>,
  )
  fireEvent.keyDown(screen.getByRole('combobox', { name: '颜色' }), { key: 'Enter' })
  const option = await screen.findByRole('option', { name: '蓝' })
  cleanup()
  render(
    <DropdownMenu open>
      <DropdownMenuTrigger asChild>
        <button type="button">颜色</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuRadioGroup value="blue">
          <DropdownMenuRadioItem value="blue">蓝</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>,
  )
  const row = await screen.findByRole('menuitemradio', { name: '蓝' })
  expect(option.className).toBe(row.className)
  expect(option.firstElementChild?.className).toBe(row.firstElementChild?.className)
  expect(option.firstElementChild?.querySelector('svg')).not.toBeNull()
  expect(option.lastElementChild?.textContent).toBe('蓝')
})

it('DropdownMenu opens from its trigger and runs the chosen item', async () => {
  const onSelect = vi.fn()
  render(
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button">菜单</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem onSelect={onSelect}>重命名</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>,
  )
  const trigger = screen.getByRole('button', { name: '菜单' })
  fireEvent.pointerDown(trigger, { button: 0, ctrlKey: false })
  const item = await screen.findByRole('menuitem', { name: '重命名' })
  expect(screen.getByRole('menu').getAttribute('data-slot')).toBe('dropdown-menu-content')
  fireEvent.click(item)
  expect(onSelect).toHaveBeenCalledTimes(1)
})

it('DropdownMenuRadioItem marks the chosen one with the kit check and only that one', async () => {
  render(
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button">外观</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuRadioGroup value="dark">
          <DropdownMenuRadioItem value="light">浅色</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">深色</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>,
  )
  fireEvent.pointerDown(screen.getByRole('button', { name: '外观' }), { button: 0, ctrlKey: false })
  const chosen = await screen.findByRole('menuitemradio', { name: '深色' })
  const other = screen.getByRole('menuitemradio', { name: '浅色' })
  expect(chosen.getAttribute('aria-checked')).toBe('true')
  expect(chosen.querySelector('svg[data-icon="done"]')).not.toBeNull()
  expect(other.querySelector('svg[data-icon="done"]')).toBeNull()
})

function chooser() {
  render(
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button">外观</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuRadioGroup value="system">
          <DropdownMenuRadioItem value="light">浅色</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="system">跟随系统</DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="dark">深色</DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>,
  )
  return screen.getByRole('button', { name: '外观' })
}

it('DropdownMenu opened by Enter, Space or ↓ puts the focus on the checked item', async () => {
  for (const key of ['Enter', ' ', 'ArrowDown']) {
    const trigger = chooser()
    trigger.focus()
    fireEvent.keyDown(trigger, { key })
    const chosen = await screen.findByRole('menuitemradio', { name: '跟随系统' })
    await vi.waitFor(() => expect(document.activeElement).toBe(chosen))
    cleanup()
  }
})

it('a submenu opened by the keys puts the focus on its checked item', async () => {
  render(
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button">更多</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>权限处理</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup value="bypass">
              <DropdownMenuRadioItem value="never">需要时拒绝</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="ask">需要时问我</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="bypass">跳过询问</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>,
  )
  const trigger = screen.getByRole('button', { name: '更多' })
  trigger.focus()
  fireEvent.keyDown(trigger, { key: 'Enter' })
  const sub = await screen.findByRole('menuitem', { name: '权限处理' })
  await vi.waitFor(() => expect(document.activeElement).toBe(sub))
  fireEvent.keyDown(sub, { key: 'ArrowRight' })
  const chosen = await screen.findByRole('menuitemradio', { name: '跳过询问' })
  await vi.waitFor(() => expect(document.activeElement).toBe(chosen))
  const own = document.querySelector<HTMLElement>(
    '[data-slot="dropdown-menu-sub-content"] [data-glide-highlight=""]',
  )
  expect(own?.style.opacity).toBe('1')
})

it('DropdownMenu opened by ↑ puts the focus on the last item', async () => {
  const trigger = chooser()
  trigger.focus()
  fireEvent.keyDown(trigger, { key: 'ArrowUp' })
  const last = await screen.findByRole('menuitemradio', { name: '深色' })
  await vi.waitFor(() => expect(document.activeElement).toBe(last))
})

it('Sheet 的内容区自己滚：标题、脚与关闭钮在它外面；上下两侧的整层不高过窗口', () => {
  const drawn = (side: 'top' | 'right' | 'bottom' | 'left') => (
    <Sheet open>
      <SheetContent side={side}>
        <SheetHeader>
          <SheetTitle>标题</SheetTitle>
          <SheetDescription>说明</SheetDescription>
        </SheetHeader>
        <SheetBody className="own">
          <Button>里面的</Button>
        </SheetBody>
        <SheetFooter>脚</SheetFooter>
      </SheetContent>
    </Sheet>
  )
  const { rerender } = render(drawn('right'))
  const sheet = screen.getByRole('dialog')
  const slots = [...sheet.children].map(child => child.getAttribute('data-slot'))
  expect(slots).toEqual(['sheet-header', 'sheet-body', 'sheet-footer', null])
  expect(sheet.lastElementChild).toBe(screen.getByRole('button', { name: '关闭' }))
  const body = sheet.querySelector('[data-slot="sheet-body"]')!
  expect([...body.classList]).toEqual(expect.arrayContaining(['overflow-y-auto', 'flex-1', 'own']))
  for (const side of ['top', 'bottom'] as const) {
    rerender(drawn(side))
    expect(screen.getByRole('dialog').classList.contains('max-h-full'), side).toBe(true)
  }
})

it('Sheet opens as a dialog with a named close control', async () => {
  const onOpenChange = vi.fn()
  render(
    <Sheet onOpenChange={onOpenChange}>
      <SheetTrigger asChild>
        <button type="button">打开侧栏</button>
      </SheetTrigger>
      <SheetContent>
        <SheetTitle>侧栏标题</SheetTitle>
        <SheetDescription>说明</SheetDescription>
      </SheetContent>
    </Sheet>,
  )
  fireEvent.click(screen.getByRole('button', { name: '打开侧栏' }))
  const dialog = await screen.findByRole('dialog', { name: '侧栏标题' })
  expect(dialog.getAttribute('data-side')).toBe('right')
  fireEvent.click(screen.getByRole('button', { name: '关闭' }))
  expect(onOpenChange).toHaveBeenLastCalledWith(false)
})

it('Sheet takes its close label from the caller', async () => {
  render(
    <Sheet defaultOpen>
      <SheetContent closeLabel="Close it">
        <SheetTitle>标题</SheetTitle>
        <SheetDescription>说明</SheetDescription>
      </SheetContent>
    </Sheet>,
  )
  expect(await screen.findByRole('button', { name: 'Close it' })).toBeTruthy()
})

it('Field names its control and shows its hint; Section is a region named by its title', () => {
  render(
    <Section id="basic" title="基本信息" badge={<span>已改</span>}>
      <Field id="title" label="标题" hint="不超过 20 字">
        <Input id="title" />
      </Field>
    </Section>,
  )
  expect(screen.getByRole('region', { name: '基本信息' })).toBeTruthy()
  expect(screen.getByLabelText('标题')).toBeTruthy()
  expect(screen.getByText('不超过 20 字')).toBeTruthy()
  expect(screen.getByText('已改')).toBeTruthy()
})

it.each(['light', 'dark'] as const)('every control renders under the %s theme', theme => {
  document.documentElement.dataset['theme'] = theme
  render(
    <TooltipProvider>
      <Button>按钮</Button>
      <Input aria-label="输入" />
      <Textarea aria-label="多行" />
      <Checkbox aria-label="勾选" />
      <Switch aria-label="开关" />
      <RadioGroup aria-label="单选">
        <RadioGroupItem value="a" aria-label="甲" />
      </RadioGroup>
      <Segmented
        label="分段"
        value="a"
        onValueChange={() => undefined}
        options={[{ value: 'a', label: '甲段' }]}
      />
      <Table>
        <TableBody>
          <TableRow>
            <TableCell>格</TableCell>
          </TableRow>
        </TableBody>
      </Table>
      <Select>
        <SelectTrigger aria-label="选择器">
          <SelectValue placeholder="选" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="x">叉</SelectItem>
        </SelectContent>
      </Select>
    </TooltipProvider>,
  )
  expect(document.documentElement.dataset['theme']).toBe(theme)
  for (const name of ['按钮', '甲段']) expect(screen.getByRole('button', { name })).toBeTruthy()
  for (const name of ['输入', '多行']) expect(screen.getByRole('textbox', { name })).toBeTruthy()
  expect(screen.getByRole('checkbox', { name: '勾选' })).toBeTruthy()
  expect(screen.getByRole('switch', { name: '开关' })).toBeTruthy()
  expect(screen.getByRole('radio', { name: '甲' })).toBeTruthy()
  expect(screen.getByRole('table')).toBeTruthy()
  expect(screen.getByRole('combobox', { name: '选择器' })).toBeTruthy()
})

/** A file box as a browser keeps it: it tells of a pick only when it does not hold that file already. */
function pickInto(box: HTMLInputElement) {
  let held = ''
  Object.defineProperty(box, 'value', { get: () => held, set: (value: string) => (held = value) })
  return (...files: readonly File[]) => {
    const picked = files.map(file => file.name).join()
    if (picked === held) return
    held = picked
    fireEvent.change(box, { target: { files } })
  }
}

it('选文件：露出来的只有调用方的钮，按它打开选择；同一个文件连选两次都告诉调用方，没选到不算', () => {
  const picked = vi.fn()
  render(
    <FilePicker label="选择附件" accept="image/*" multiple onPick={picked}>
      <Button variant="outline">选文件</Button>
    </FilePicker>,
  )
  const box = screen.getByLabelText('选择附件') as HTMLInputElement
  expect([box.type, box.hidden, box.tabIndex, box.accept]).toEqual(['file', true, -1, 'image/*'])
  expect([box.multiple, box.hasAttribute('webkitdirectory')]).toEqual([true, false])
  const opened = vi.spyOn(box, 'click').mockImplementation(() => undefined)
  fireEvent.click(screen.getByRole('button', { name: '选文件' }))
  expect(opened).toHaveBeenCalledTimes(1)
  const pick = pickInto(box)
  const file = new File(['a'], 'a.png')
  pick(file)
  pick(file)
  expect(picked.mock.calls).toEqual([[[file]], [[file]]])
  fireEvent.change(box, { target: { files: [] } })
  expect(picked).toHaveBeenCalledTimes(2)
})

it('选文件：可以选目录；钮不能用时按不开，钮自己的按下与引用照旧', () => {
  const pressed = vi.fn()
  const own: { current: HTMLButtonElement | null } = { current: null }
  const drawn = (isBusy: boolean) => (
    <FilePicker directory onPick={() => undefined}>
      <Button ref={own} disabled={isBusy} onClick={pressed}>
        选择目录
      </Button>
    </FilePicker>
  )
  const { container, rerender } = render(drawn(false))
  const box = container.querySelector('input')!
  expect([box.multiple, box.hasAttribute('webkitdirectory')]).toEqual([false, true])
  const opened = vi.spyOn(box, 'click').mockImplementation(() => undefined)
  const button = screen.getByRole('button')
  expect(own.current).toBe(button)
  fireEvent.click(button)
  rerender(drawn(true))
  fireEvent.click(button)
  expect([opened.mock.calls.length, pressed.mock.calls.length]).toEqual([1, 1])
})

import type { BrowserAnswer, BrowserInput, BrowserQuestion } from '@omne-harness/browser-protocol'
import { FOR_PERSON } from '@omne-harness/shell-contract'
import {
  Button,
  formatBytes,
  Input,
  Popover,
  PopoverAnchor,
  PopoverContent,
} from '@omne-harness/ui-kit'
import { useRef, useState, type ReactNode } from 'react'
import { siteOf } from '../model/answers.ts'
import type { Place } from '../model/tab-sight.ts'
import { browserQuestion } from '../parts.ts'

type Of<K extends BrowserQuestion['kind']> = Extract<BrowserQuestion, { kind: K }>
export type Replies = Readonly<{
  /** Without an answer: no. */
  answer: (answer?: BrowserAnswer) => void
  hand: (files: readonly File[]) => void
  act: (input: BrowserInput) => void
  open: (url: string) => void
  copy: (text: string) => void
  /** Types what the person has on their clipboard. */
  paste: () => void
}>

/** A page asks in the middle of its own picture, under the name of its site: what it says is its word, not ours. */
function Sheet({
  site,
  says,
  children,
  onNo,
}: Readonly<{ site: string; says: string; children: ReactNode; onNo: () => void }>) {
  return (
    <div
      className="browser-question"
      role="alertdialog"
      aria-label={says}
      {...browserQuestion.props}
      {...FOR_PERSON}
      onKeyDown={event => {
        if (event.key !== 'Escape') return
        event.stopPropagation()
        onNo()
      }}
    >
      <p className="browser-tab-site">{site}</p>
      <p className="browser-question-says">{says}</p>
      <div className="browser-question-row">{children}</div>
    </div>
  )
}

function Said({
  question,
  site,
  answer,
}: Readonly<{ question: Of<'alert' | 'confirm' | 'prompt' | 'leave'>; site: string }> &
  Pick<Replies, 'answer'>) {
  const [text, setText] = useState('given' in question ? question.given : '')
  const leaving = question.kind === 'leave'
  const no = () => answer()
  const yes = () => answer(question.kind === 'prompt' ? { text } : {})
  const says = leaving ? '要离开这一页吗？填过的内容可能不会留下。' : question.message
  return (
    <Sheet site={site} says={says} onNo={question.kind === 'alert' ? yes : no}>
      {question.kind === 'prompt' ? (
        <Input
          autoFocus
          aria-label="你的回答"
          value={text}
          onChange={event => setText(event.target.value)}
          onKeyDown={event => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) yes()
          }}
        />
      ) : null}
      {question.kind === 'alert' ? null : (
        <Button variant="outline" onClick={no}>
          {leaving ? '留下' : '取消'}
        </Button>
      )}
      <Button autoFocus={question.kind !== 'prompt'} onClick={yes}>
        {leaving ? '离开' : '确定'}
      </Button>
    </Sheet>
  )
}

function Files({
  question,
  site,
  answer,
  hand,
}: Readonly<{ question: Of<'files'>; site: string }> & Pick<Replies, 'answer' | 'hand'>) {
  const field = useRef<HTMLInputElement>(null)
  const [handing, setHanding] = useState(false)
  const what = question.directories ? '文件夹' : '文件'
  return (
    <Sheet site={site} says={`这一页要你选${what}`} onNo={() => answer()}>
      <Input
        ref={field}
        type="file"
        hidden
        multiple={question.several}
        {...(question.directories ? { webkitdirectory: '' } : {})}
        onChange={event => {
          const files = [...(event.target.files ?? [])]
          if (files.length === 0) return
          setHanding(true)
          hand(files)
        }}
      />
      <Button variant="outline" disabled={handing} onClick={() => answer()}>
        不选
      </Button>
      <Button autoFocus aria-busy={handing} onClick={() => field.current?.click()}>
        {handing ? '正在交进去' : `选${what}`}
      </Button>
    </Sheet>
  )
}

function Download({
  question,
  answer,
}: Readonly<{ question: Of<'download'> }> & Pick<Replies, 'answer'>) {
  const { name, bytes, url } = question
  const size = bytes === 0 ? '大小不明' : formatBytes(bytes)
  return (
    <Sheet site={siteOf(url)} says={`要把「${name}」（${size}）存到下载吗？`} onNo={() => answer()}>
      <Button variant="outline" onClick={() => answer()}>
        不存
      </Button>
      <Button autoFocus onClick={() => answer({ save: true })}>
        存到下载
      </Button>
    </Sheet>
  )
}

/** A list hung on the place in the page that asked for it. */
function Hung({
  place,
  scale,
  label,
  children,
  onNo,
}: Readonly<{
  place: Place
  scale: number
  label: string
  children: ReactNode
  onNo: () => void
}>) {
  const at = {
    left: place.x * scale,
    top: place.y * scale,
    width: place.width * scale,
    height: place.height * scale,
  }
  return (
    <Popover open onOpenChange={open => (open ? undefined : onNo())}>
      <PopoverAnchor asChild>
        <div className="browser-anchor" style={at} />
      </PopoverAnchor>
      <PopoverContent
        align="start"
        className="browser-hung"
        aria-label={label}
        onCloseAutoFocus={event => event.preventDefault()}
        {...browserQuestion.props}
        {...FOR_PERSON}
      >
        {children}
      </PopoverContent>
    </Popover>
  )
}

const steps: Readonly<Record<string, number>> = { ArrowUp: -1, ArrowDown: 1 }

/** The rows of a hung list; the arrows walk it. */
function Rows({ role, children }: Readonly<{ role: 'listbox' | 'menu'; children: ReactNode }>) {
  return (
    <div
      role={role}
      onKeyDown={event => {
        const step = steps[event.key]
        if (step === undefined) return
        event.preventDefault()
        const rows = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)')]
        const now = rows.indexOf(document.activeElement as HTMLElement)
        rows.at((now + step) % rows.length)?.focus()
      }}
    >
      {children}
    </div>
  )
}

const Row = (props: React.ComponentProps<typeof Button>) => (
  <Button variant="ghost" className="browser-hung-row" {...props} />
)

function Options({ question, answer }: Readonly<{ question: Of<'option'> }> & Replies) {
  return (
    <Rows role="listbox">
      {question.options.map(({ label, disabled }, option) => (
        <Row
          key={option}
          role="option"
          autoFocus={option === question.chosen}
          aria-selected={option === question.chosen}
          disabled={disabled}
          onClick={() => answer({ option })}
        >
          {label || '（空）'}
        </Row>
      ))}
    </Rows>
  )
}

function Value({ question, answer }: Readonly<{ question: Of<'value'> }> & Replies) {
  const [value, setValue] = useState(question.value)
  const { type, min, max, step } = question
  const limits = Object.fromEntries(
    Object.entries({ min, max, step }).filter(([, limit]) => limit !== ''),
  )
  return (
    <form
      className="browser-question-row"
      onSubmit={event => {
        event.preventDefault()
        answer({ value })
      }}
    >
      <Input
        autoFocus
        aria-label="要填的值"
        type={type}
        {...limits}
        value={value}
        onChange={event => setValue(event.target.value)}
      />
      <Button type="submit">确定</Button>
    </form>
  )
}

function Menu({
  question,
  answer,
  act,
  open,
  copy,
  paste,
}: Readonly<{ question: Of<'menu'> }> & Replies) {
  const { text, edits, link, image } = question
  const then = (go: () => void) => () => {
    answer()
    go()
  }
  const key = (name: string) => then(() => act({ act: 'key', key: name }))
  return (
    <Rows role="menu">
      {text === '' ? null : <Row onClick={key('Meta+c')}>复制</Row>}
      {edits && text !== '' ? <Row onClick={key('Meta+x')}>剪切</Row> : null}
      {edits ? (
        <>
          <Row onClick={then(paste)}>粘贴</Row>
          <Row onClick={key('Meta+a')}>全选</Row>
        </>
      ) : null}
      {link === undefined ? null : (
        <>
          <Row onClick={then(() => open(link))}>在新标签打开链接</Row>
          <Row onClick={then(() => copy(link))}>复制链接</Row>
        </>
      )}
      {image === undefined ? null : <Row onClick={then(() => copy(image))}>复制图片地址</Row>}
      <Row onClick={then(() => act({ act: 'back' }))}>后退</Row>
      <Row onClick={then(() => act({ act: 'reload' }))}>重新加载</Row>
    </Rows>
  )
}

const HUNG = { option: '可选的项', value: '填一个值', menu: '这里能做的事' } as const

/** What the page asks of the person who has it, answered where they see it. */
export function PageQuestion({
  question,
  site,
  scale,
  ...replies
}: Readonly<{ question: BrowserQuestion; site: string; scale: number }> & Replies) {
  switch (question.kind) {
    case 'files':
      return <Files question={question} site={site} {...replies} />
    case 'download':
      return <Download question={question} {...replies} />
    case 'option':
    case 'value':
    case 'menu':
      return (
        <Hung
          place={question.place}
          scale={scale}
          label={HUNG[question.kind]}
          onNo={() => replies.answer()}
        >
          {question.kind === 'option' ? <Options question={question} {...replies} /> : null}
          {question.kind === 'value' ? <Value question={question} {...replies} /> : null}
          {question.kind === 'menu' ? <Menu question={question} {...replies} /> : null}
        </Hung>
      )
    default:
      return <Said question={question} site={site} answer={replies.answer} />
  }
}

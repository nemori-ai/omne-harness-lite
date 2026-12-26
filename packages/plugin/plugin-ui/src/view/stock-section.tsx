import type { StockedPluginView } from '@omne-harness/plugin-protocol'
import { Button, ImpactPanel, InlineNotice } from '@omne-harness/ui-kit'
import { useCallback, useEffect, useRef, useState, type JSX, type ReactNode } from 'react'
import { Reaches } from './reach-lists.tsx'
import type { StockFace, StockInstallAsked, StockRead } from './stock.ts'

type Sent =
  | Readonly<{ kind: 'idle' }>
  | Readonly<{ kind: 'sending'; asked: StockInstallAsked }>
  | Readonly<{ kind: 'unknown'; asked: StockInstallAsked }>
  | Readonly<{ kind: 'refused'; text: string }>
  | Readonly<{ kind: 'done'; name: string; told: string | null }>

const IDLE: Sent = { kind: 'idle' }
const TITLE = '可以装上的'

/** What the application came with, each a word away from being installed; nothing where there is none. */
export function StockSection({
  stock,
  held,
  installed,
  rowOf,
}: Readonly<{
  stock: StockFace
  /** What the tenant holds, in a word that changes with it: then what is left to install is read again. */
  held: string
  installed: () => void
  /** Where one that is held stands in the list of them; null while it does not. */
  rowOf: (name: string) => HTMLElement | null
}>): JSX.Element | null {
  const [read, setRead] = useState<StockRead | null>(null)
  const [asking, ask] = useState<StockedPluginView | null>(null)
  const [sent, setSent] = useState<Sent>(IDLE)
  const pressed = useRef<Readonly<{ by: HTMLElement; name: string }> | null>(null)
  const line = useRef<HTMLDivElement>(null)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => void (live.current = false)
  }, [])
  const look = useCallback(async (): Promise<void> => {
    const now = await stock.read()
    if (live.current) setRead(now)
  }, [stock])
  useEffect(() => void look(), [look, held])
  useEffect(() => {
    if (sent.kind !== 'done' || sent.told !== null) return
    const row = rowOf(sent.name)
    if (row === null) return
    if (line.current?.contains(document.activeElement) === true) row.focus()
    setSent(IDLE)
  }, [held, sent, rowOf])
  const send = async (asked: StockInstallAsked): Promise<void> => {
    setSent({ kind: 'sending', asked })
    const answer = await stock.install(asked)
    if (!live.current) return
    if (answer.kind === 'unknown') return setSent({ kind: 'unknown', asked })
    setSent(answer.kind === 'refused' ? answer : { ...answer, name: asked.name })
    installed()
    void look()
  }
  const backTo = (): HTMLElement | null => {
    if (line.current !== null || pressed.current === null) return line.current
    const { by, name } = pressed.current
    return by.isConnected ? by : rowOf(name)
  }
  const isUnread = read?.kind === 'unavailable'
  const offered = (read?.kind === 'read' ? read.plugins : []).filter(
    ({ standing }) => standing === 'absent' || standing === 'other',
  )
  if (offered.length === 0 && !isUnread && sent.kind === 'idle') return null
  return (
    <Framed>
      {sent.kind === 'idle' ? null : (
        <div ref={line} tabIndex={-1} className="plugin-stock-sent">
          <SentLine
            sent={sent}
            again={asked => {
              line.current?.focus()
              void send(asked)
            }}
          />
        </div>
      )}
      {isUnread ? (
        <InlineNotice
          tone="caution"
          role="status"
          action={{ label: '重试', onClick: () => void look() }}
        >
          <p>现在读不出有哪些可以装上</p>
        </InlineNotice>
      ) : null}
      {offered.length === 0 ? null : (
        <ul className="plugin-stock-list" aria-label={TITLE}>
          {offered.map(plugin => (
            <li key={plugin.name}>
              <span>
                <strong>{nameOf(plugin)}</strong>
                <span>{plugin.summary}</span>
                {plugin.standing === 'other' ? (
                  <span>随应用带来的有新的一版，你手上的那一份没有动。</span>
                ) : null}
              </span>
              <Button
                variant="outline"
                size="compact"
                disabled={sent.kind === 'sending' || sent.kind === 'unknown'}
                aria-label={`${wordOf(plugin)}「${nameOf(plugin)}」`}
                onClick={({ currentTarget }) => {
                  pressed.current = { by: currentTarget, name: plugin.name }
                  setSent(IDLE)
                  ask(plugin)
                }}
              >
                {wordOf(plugin)}
              </Button>
            </li>
          ))}
        </ul>
      )}
      {asking === null ? null : (
        <Asking
          plugin={asking}
          returnFocus={backTo}
          close={() => ask(null)}
          confirm={() =>
            void send({
              operation: crypto.randomUUID(),
              name: asking.name,
              version: asking.version,
              replace: asking.standing === 'other',
            })
          }
        />
      )}
    </Framed>
  )
}

const wordOf = ({ standing }: StockedPluginView): string =>
  standing === 'other' ? '换成新的' : '装上'

/** What a person calls it: what it puts there, when all of that has one name. */
function nameOf({ name, places }: StockedPluginView): string {
  const titles = new Set(places.map(({ title }) => title))
  const [title] = titles
  return titles.size === 1 && title !== undefined ? title : name
}

function Framed({ children }: Readonly<{ children: ReactNode }>): JSX.Element {
  return (
    <section className="plugin-stock">
      <h3 className="plugin-view-section">{TITLE}</h3>
      {children}
    </section>
  )
}

function SentLine({
  sent,
  again,
}: Readonly<{
  sent: Exclude<Sent, { kind: 'idle' }>
  again: (asked: StockInstallAsked) => void
}>): JSX.Element {
  switch (sent.kind) {
    case 'sending':
      return (
        <p role="status" className="plugin-view-standing">
          正在装上…
        </p>
      )
    case 'done':
      return (
        <InlineNotice tone={sent.told === null ? 'info' : 'neutral'} role="status">
          <p>{sent.told ?? '装上了。'}</p>
        </InlineNotice>
      )
    case 'unknown':
      return (
        <InlineNotice
          tone="unknown"
          role="status"
          action={{ label: '再问一次', onClick: () => again(sent.asked) }}
        >
          <p>没有等到答复，不知道装上没有</p>
        </InlineNotice>
      )
    case 'refused':
      return (
        <InlineNotice tone="danger" role="alert">
          <p>{sent.text}</p>
        </InlineNotice>
      )
  }
}

function Asking({
  plugin,
  returnFocus,
  close,
  confirm,
}: Readonly<{
  plugin: StockedPluginView
  returnFocus: () => HTMLElement | null
  close: () => void
  confirm: () => void
}>): JSX.Element {
  const isNewer = plugin.standing === 'other'
  const title = nameOf(plugin)
  return (
    <ImpactPanel
      open
      onOpenChange={next => {
        if (!next) close()
      }}
      title={isNewer ? `把「${title}」换成随应用带来的这一版` : `装上「${title}」`}
      affected={<Brings plugin={plugin} />}
      kept={isNewer ? '你手上的那一版留在它的版本里，不会丢。' : undefined}
      confirmLabel={wordOf(plugin)}
      cancelLabel={isNewer ? '不换' : '不装'}
      returnFocus={returnFocus}
      onConfirm={() => {
        confirm()
        close()
      }}
    />
  )
}

function Brings({ plugin: { places, hosts } }: Readonly<{ plugin: StockedPluginView }>) {
  return (
    <>
      <ul className="plugin-view-taken-back" aria-label="它会放上这些">
        {places.map(({ side, point, key, id = '', title, code }) => (
          <li key={`${side}\n${point}\n${key}\n${id}`}>
            {`「${title ?? key}」${key === '' || title === undefined ? '' : `，用在 ${key}`}：`}
            {code ? `会运行的代码，在${side === 'server' ? '服务端' : '客户端'}跑` : '只带数据'}
          </li>
        ))}
      </ul>
      <Reaches hosts={hosts} />
    </>
  )
}

import type { LongRunAskView, LongRunLineView } from '@omne-harness/long-run-protocol'
import { Button, Disclosure, DoneIcon, EmptyState, ProcessIcon } from '@omne-harness/ui-kit'
import { useId, type ReactNode } from 'react'
import type { LineDriver, SaidState } from '../model/line-driver.ts'
import { becameOf, leadOf, sharesOf, sorted, underOf, whereOf } from '../model/words.ts'
import { longRunPanel } from '../parts.ts'
import { useLine } from './use-line.ts'

function Part({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id}>
      <h3 id={id} className="long-run-heading">
        {title}
      </h3>
      {children}
    </section>
  )
}

function Row({ ask }: { readonly ask: LongRunAskView }) {
  const isMet = ask.met !== null
  const under =
    ask.met === null
      ? underOf(ask)
      : [
          `看到：${ask.met.saw}`,
          ask.met.again === null ? '它没法再核，请你自己看一眼。' : `再看一次：${ask.met.again}`,
        ]
  return (
    <li className="long-run-row" data-state={isMet ? 'met' : ask.with}>
      <span className="long-run-mark">{isMet ? <DoneIcon aria-hidden="true" /> : null}</span>
      <div>
        <p>{ask.says}</p>
        {under.map(line => (
          <p key={line} className="long-run-meta">
            {line}
          </p>
        ))}
      </div>
      {isMet ? null : <span className="long-run-end">{whereOf(ask)}</span>}
    </li>
  )
}

const Rows = ({ asks }: { readonly asks: readonly LongRunAskView[] }) => (
  <ul className="long-run-list">
    {asks.map(ask => (
      <Row key={ask.id} ask={ask} />
    ))}
  </ul>
)

const CANNOT_READ = '（这句现在读不出来）'

function Arrived({ items }: Pick<LongRunLineView, 'items'>) {
  if (items.length === 0) return null
  return (
    <Part title="刚收到，还没安排">
      <ul className="long-run-list">
        {items.map(({ id, kind, says }) => (
          <li key={id} className="long-run-row">
            <span className="long-run-mark" />
            <p>{kind === 'word' ? (says ?? CANNOT_READ) : `别人改了 ${says ?? ''}`}</p>
          </li>
        ))}
      </ul>
    </Part>
  )
}

function Said({
  driver,
  line,
  said,
}: Readonly<{ driver: LineDriver; line: LongRunLineView; said: SaidState | null }>) {
  return (
    <Disclosure
      label={`你说过的话，${String(line.words)} 句，各成了什么`}
      onOpenChange={open => {
        if (open) void driver.showSaid()
      }}
    >
      {said === null ? null : (
        <>
          <ol className="long-run-said">
            {said.said.map(each => (
              <li key={each.id}>
                <span className="long-run-meta">{each.id.slice(1)}</span>
                <div>
                  <p>{each.opening ? '开长程之前说的' : (each.says ?? CANNOT_READ)}</p>
                  {becameOf(each, line).map(landed => (
                    <p key={landed} className="long-run-meta">
                      {landed}
                    </p>
                  ))}
                </div>
              </li>
            ))}
          </ol>
          {said.failed ? (
            <p role="status" className="long-run-meta">
              现在读不到。
            </p>
          ) : null}
          {said.before === null ? null : (
            <Button
              variant="ghost"
              size="compact"
              disabled={said.isReading}
              onClick={() => void driver.showEarlier()}
            >
              更早的
            </Button>
          )}
        </>
      )}
    </Disclosure>
  )
}

const bytesOf = (lines: readonly string[]): number =>
  new TextEncoder().encode(lines.join('\n')).length

function Told({ told }: Pick<LongRunLineView, 'told'>) {
  const parts = [
    ['要办的', told.asks],
    ['还没看过的', told.open],
  ] as const
  return (
    <Disclosure label="agent 换一段接手时，读到的原文">
      <div className="long-run-told">
        {parts.map(([head, lines]) =>
          lines.length === 0 ? null : (
            <div key={head}>
              <p className="long-run-told-head">{head}</p>
              {lines.map(each => (
                <p key={each}>{each}</p>
              ))}
            </div>
          ),
        )}
        <p className="long-run-meta">
          {told.asks.length + told.open.length === 0
            ? '眼下没有要告诉它的。'
            : `一字不改，共 ${String(bytesOf([...told.asks, ...told.open]))} 字节`}
          {told.more === 0 ? '' : `；还有 ${String(told.more)} 条放不下，它自己会去查`}
        </p>
      </div>
    </Disclosure>
  )
}

/** The book of one conversation for the person: what is left, what waits on them, and what became of what they said. `asks`: their cards, drawn by whoever owns them. */
export function LongRunPanel({ driver, asks }: Readonly<{ driver: LineDriver; asks?: ReactNode }>) {
  const { read, line, said } = useLine(driver)
  if (line === null)
    return (
      <div className="long-run-panel" {...longRunPanel.props}>
        {read === 'unavailable' ? (
          <p role="status" className="long-run-meta">
            现在读不到。连上之后会自己再读。
          </p>
        ) : null}
      </div>
    )
  const { open, met, unchecked } = sorted(line)
  const rules = line.rules ?? []
  const shares = sharesOf(line)
  const isEmpty = line.asks.length + line.items.length + rules.length === 0
  return (
    <div className="long-run-panel" {...longRunPanel.props}>
      {read === 'unavailable' ? (
        <p role="status" className="long-run-stale">
          现在读不到最新的。下面是上次读到的。
        </p>
      ) : null}
      {isEmpty ? (
        <EmptyState
          icon={ProcessIcon}
          title="你说的每件事，都会记到这里。"
          hint="还差什么、等你定什么，回来看一眼就知道。"
        />
      ) : (
        <header>
          <p className="long-run-lead">{leadOf(line)}</p>
          {shares === '' ? null : <p className="long-run-meta">{shares}</p>}
        </header>
      )}
      {open.some(ask => ask.with === 'person') && asks !== undefined ? (
        <Part title="等你定">{asks}</Part>
      ) : null}
      <Arrived items={line.items} />
      {open.length === 0 ? null : (
        <Part title="还差的">
          <Rows asks={open} />
        </Part>
      )}
      {rules.length === 0 ? null : (
        <Part title="一直要守的">
          <ul className="long-run-list">
            {rules.map(({ id, says, was }) => (
              <li key={id} className="long-run-row">
                <span className="long-run-mark" />
                <div>
                  <p>{says}</p>
                  {was === null ? null : <p className="long-run-meta">{`原来说的是：${was}`}</p>}
                </div>
              </li>
            ))}
          </ul>
        </Part>
      )}
      {unchecked.length === 0 ? null : (
        <Part title="它说办到了，但没法再核">
          <Rows asks={unchecked} />
        </Part>
      )}
      {met.length === 0 ? null : (
        <Part title="办到了">
          <Rows asks={met} />
        </Part>
      )}
      <section className="long-run-folds">
        <Said driver={driver} line={line} said={said} />
        <Told told={line.told} />
        <p className="long-run-meta">要改、要撤，在对话里说一句就行。</p>
      </section>
    </div>
  )
}

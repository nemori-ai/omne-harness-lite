import type { ImExchangeView } from '@omne-harness/im-protocol'
import {
  Ago,
  Button,
  Disclosure,
  IconButton,
  InlineNotice,
  OpenIcon,
  PauseIcon,
  PlayIcon,
  StateWord,
} from '@omne-harness/ui-kit'
import { encodeInstant, parseInstant } from '@omne-harness/utc-instant'
import { useEffect, type JSX } from 'react'
import type { ImDriver, ImState, Talk } from '../model/im-driver.ts'
import { moveOf, placeOf, refusedText, talkOf } from '../model/words.ts'
import { imExchange } from '../parts.ts'

export type ExchangeListProps = Readonly<{
  driver: ImDriver
  state: ImState
  /** The exchange a jump named: it is open. */
  named: string | undefined
  onOpenSession: ((session: string) => void) | undefined
}>

const When = ({ at }: Readonly<{ at: string }>): JSX.Element | null => {
  const read = parseInstant(at)
  return read.ok ? <Ago at={encodeInstant(read.value)} /> : null
}

function Said({ talk, onEarlier }: Readonly<{ talk: Talk; onEarlier: () => void }>): JSX.Element {
  if (talk.read === 'unavailable' && talk.messages.length === 0)
    return (
      <p role="status" className="im-meta">
        现在从平台上取不到这段话。
      </p>
    )
  return (
    <>
      {talk.before === null ? null : (
        <Button variant="ghost" size="compact" onClick={onEarlier}>
          更早的
        </Button>
      )}
      <ol className="im-said">
        {talk.messages.map(({ id, from, ours, text, at }) => (
          <li key={id}>
            <p className="im-meta">
              {ours ? '助理' : from} <When at={at} />
            </p>
            <p className="im-words">{text}</p>
          </li>
        ))}
      </ol>
      {talk.read === 'loading' && talk.messages.length === 0 ? (
        <p role="status" className="im-meta">
          正在取
        </p>
      ) : null}
    </>
  )
}

function Exchange({
  exchange,
  driver,
  state,
  named,
  onOpenSession,
}: ExchangeListProps & Readonly<{ exchange: ImExchangeView }>): JSX.Element {
  const { id, session, lastAt } = exchange
  const now = talkOf(exchange)
  const isNamed = named === id
  const name = placeOf(exchange)
  const move = moveOf(exchange)
  const talk = state.talks[id]
  useEffect(() => {
    if (isNamed) void driver.showTalk(id)
  }, [driver, id, isNamed])
  return (
    <li className="im-exchange" {...imExchange.props}>
      <div className="im-exchange-line">
        <p className="im-exchange-name">{name}</p>
        {now.says === null ? null : <span className="im-meta">{now.says}</span>}
        {now.state === null ? null : <StateWord state={now.state} />}
        <span className="im-meta">
          <When at={lastAt} />
        </span>
        {session === null || onOpenSession === undefined ? null : (
          <IconButton
            label={`去和 ${name} 有关的那段对话`}
            size="icon-compact"
            onClick={() => onOpenSession(session)}
          >
            <OpenIcon aria-hidden="true" />
          </IconButton>
        )}
        <IconButton
          label={
            move === 'take-over'
              ? `接手：你自己跟 ${name} 谈，助理先不说话`
              : exchange.late === true
                ? `让助理起草给 ${name} 的回话`
                : `交还：让助理接着跟 ${name} 谈`
          }
          size="icon-compact"
          disabled={state.moving !== null}
          onClick={() => void driver.move(id, move)}
        >
          {move === 'take-over' ? (
            <PauseIcon aria-hidden="true" />
          ) : (
            <PlayIcon aria-hidden="true" />
          )}
        </IconButton>
      </div>
      {state.refused?.exchange === id ? (
        <InlineNotice tone={state.refused.why === 'unknown' ? 'unknown' : 'caution'}>
          {refusedText(state.refused.why)}
        </InlineNotice>
      ) : null}
      <Disclosure
        label="说了什么"
        defaultOpen={isNamed}
        onOpenChange={open => {
          if (open) void driver.showTalk(id)
          else driver.hideTalk(id)
        }}
      >
        {talk === undefined ? null : (
          <Said talk={talk} onEarlier={() => void driver.showTalk(id, talk.before)} />
        )}
      </Disclosure>
    </li>
  )
}

export function ExchangeList(props: ExchangeListProps): JSX.Element {
  const { state, driver } = props
  return (
    <>
      <ul>
        {state.exchanges.map(exchange => (
          <Exchange key={exchange.id} {...props} exchange={exchange} />
        ))}
      </ul>
      {state.before === null ? null : (
        <Button variant="ghost" size="compact" onClick={() => void driver.readEarlier()}>
          更早的
        </Button>
      )}
    </>
  )
}

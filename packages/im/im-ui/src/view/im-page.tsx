import {
  ContactIcon,
  EmptyState,
  InlineNotice,
  LoadingState,
  PageColumn,
  PageHeader,
  Section,
} from '@omne-harness/ui-kit'
import type { Reader } from '@omne-harness/shell-contract'
import { useState, useSyncExternalStore, type JSX } from 'react'
import type { Bindings } from '../model/bindings.ts'
import type { ImDriver } from '../model/im-driver.ts'
import { connectedText } from '../model/words.ts'
import { imBriefs, imExchanges, imPage } from '../parts.ts'
import { AccountList } from './account-list.tsx'
import { BriefList, type Lent } from './brief-list.tsx'
import { ExchangeList } from './exchange-list.tsx'

export type ImPageProps = Readonly<{
  driver: ImDriver
  /** The exchange the page was opened on, when a jump named one. */
  exchange?: string | undefined
  onFill?: ((account: string) => void) | undefined
  onOpenSession?: ((session: string) => void) | undefined
  bindings?: Reader<Bindings> | undefined
  lent: Lent
}>

const nowhere: Reader<Bindings> = { get: () => undefined, subscribe: () => () => {} }

/** The company IM for the person: what it is reached by, whom the assistant talks with there, and who talks now. */
export function ImPage({
  driver,
  exchange,
  onFill,
  onOpenSession,
  bindings = nowhere,
  lent,
}: ImPageProps): JSX.Element {
  const own = useSyncExternalStore(bindings.subscribe, bindings.get)
  const state = useSyncExternalStore(driver.subscribe, driver.getState)
  const [told, setTold] = useState<string | null>(null)
  const connect = async (platform: string): Promise<void> => {
    setTold(null)
    const connected = await driver.connect(platform)
    setTold(connectedText(connected))
    if (connected.kind === 'connected') onFill?.(connected.account)
  }
  const isFirst = state.read === 'loading'
  return (
    <PageColumn className="im-page" {...imPage.props}>
      <PageHeader
        title="IM"
        description="助理在公司 IM 里替你问同事，也替你答同事。你随时可以接过来自己谈。"
      />
      {state.read === 'unavailable' ? (
        <InlineNotice tone="caution">现在读不到最新的，连上之后会自己再读。</InlineNotice>
      ) : null}
      {told === null ? null : <InlineNotice tone="caution">{told}</InlineNotice>}
      {isFirst ? (
        <LoadingState label="正在读取" />
      ) : (
        <>
          <Section id="im-accounts" title="账号">
            <AccountList
              state={state}
              onConnect={platform => void connect(platform)}
              onFill={onFill}
              bindings={own}
            />
          </Section>
          {state.briefs === null ? null : (
            <Section id="im-briefs" title="代答说明" {...imBriefs.props}>
              <BriefList driver={driver} state={state} briefs={state.briefs} lent={lent} />
            </Section>
          )}
          <Section id="im-exchanges" title="往来" {...imExchanges.props}>
            {state.exchanges.length === 0 ? (
              <EmptyState
                icon={ContactIcon}
                title="助理跟谁谈过，会列在这里。"
                hint="在对话里说一句「问下小李，周报什么时候能给」，它就会去问。"
              />
            ) : (
              <ExchangeList
                driver={driver}
                state={state}
                named={exchange}
                onOpenSession={onOpenSession}
              />
            )}
          </Section>
        </>
      )}
    </PageColumn>
  )
}

import type { BrowserSiteView } from '@omne-harness/browser-protocol'
import type { TenantId } from '@omne-harness/public-contract'
import {
  Ago,
  Button,
  ContactIcon,
  DeleteIcon,
  Disclosure,
  EmptyState,
  IconButton,
  ImpactPanel,
  InlineConfirm,
  Input,
  NoticeLine,
  PageColumn,
  PageHeader,
  ReadBlock,
  SaveReceipt,
  type NoticeFact,
  useReadAgain,
  type Heard,
} from '@omne-harness/ui-kit'
import { encodeInstant } from '@omne-harness/utc-instant'
import { useId, useRef, useState } from 'react'
import {
  clearNotice,
  deletedNotice,
  fieldWord,
  isAway,
  keptNotice,
  rememberedRead,
  sent,
  sitesRead,
  type Account,
  type Answer,
} from '../model/answers.ts'
import type { BrowserClient } from '../model/client.ts'
import {
  browserLoginSite,
  browserLoginState,
  browserPage,
  browserRemembered,
  browserRememberedRow,
} from '../parts.ts'

type Reach = Readonly<{ client: BrowserClient; tenant: TenantId; watch: Heard }>

/** What the browser keeps for the tenant: the accounts it remembers and the login state its sessions share. */
export function BrowserPage(reach: Reach) {
  const heading = useId()
  return (
    <PageColumn {...browserPage.props}>
      <PageHeader
        title="浏览器"
        titleId={heading}
        description="agent 在这台浏览器里替你登录网站时记住的账号，和网站的登录状态"
      />
      <Remembered {...reach} />
      <LoginState {...reach} />
    </PageColumn>
  )
}

function Remembered({ client, tenant, watch }: Reach) {
  const title = useId()
  const [read, again] = useReadAgain(watch, async () =>
    rememberedRead(await sent(() => client['list-remembered']({ tenant }))),
  )
  const [notice, setNotice] = useState<NoticeFact | null>(null)
  const done = (told: NoticeFact | null) => {
    setNotice(told)
    again()
  }
  return (
    <section className="browser-page-block" aria-labelledby={title} {...browserRemembered.props}>
      <h3 id={title} className="browser-page-title">
        记住的账号
      </h3>
      <ReadBlock read={read} onRetry={again}>
        {accounts =>
          accounts.length === 0 ? (
            <EmptyState icon={ContactIcon} title="agent 登录网站时，你让它记住的账号会出现在这里" />
          ) : (
            <ul className="browser-tab-list">
              {accounts.map(account => (
                <AccountRow
                  key={account.site}
                  client={client}
                  tenant={tenant}
                  account={account}
                  onDone={done}
                />
              ))}
            </ul>
          )
        }
      </ReadBlock>
      {notice === null ? null : <NoticeLine notice={notice} />}
    </section>
  )
}

type Done = Readonly<{ onDone: (told: NoticeFact | null) => void }>

/** The password goes first: when it stops half way, what is left is not the password. */
const passwordFirst = (fields: readonly string[]): readonly string[] =>
  fields.toSorted((a, b) => Number(b === 'password') - Number(a === 'password'))

function AccountRow({
  client,
  tenant,
  account: { site, fields, rememberedAt },
  onDone,
}: Omit<Reach, 'watch'> & Readonly<{ account: Account }> & Done) {
  const [deleting, setDeleting] = useState(false)
  const more = useRef<HTMLButtonElement>(null)
  const deleteAll = async () => {
    setDeleting(true)
    const answers: Answer[] = []
    for (const name of passwordFirst(fields)) {
      const answer = await sent(() => client['delete-remembered']({ tenant, site, name }))
      answers.push(answer)
      if (!isAway(answer)) break
    }
    setDeleting(false)
    onDone(deletedNotice(answers))
  }
  return (
    <li className="browser-tab-row" {...browserRememberedRow.props}>
      <div className="browser-tab-head">
        <span className="browser-tab-title">{site}</span>
        <InlineConfirm
          tone="danger"
          confirmLabel="删除"
          consequence="删除之后，agent 再登录这个网站会重新问你。"
          pending={deleting}
          onConfirm={() => void deleteAll()}
          restFocus={more}
          rest={arm => (
            <IconButton ref={more} label="删除这个账号" onClick={arm}>
              <DeleteIcon aria-hidden="true" />
            </IconButton>
          )}
        />
      </div>
      <div className="browser-tab-meta">
        <span className="browser-tab-site">{fields.map(fieldWord).join('、')}</span>
        {rememberedAt === undefined ? null : (
          <Ago at={encodeInstant(rememberedAt)} className="browser-tab-site" />
        )}
      </div>
      {fields.map(name => (
        <Replace
          key={name}
          site={site}
          name={name}
          isBlocked={deleting}
          replace={value => client['replace-remembered']({ tenant, site, name, value })}
          onDone={onDone}
        />
      ))}
    </li>
  )
}

function Replace({
  site,
  name,
  isBlocked,
  replace,
  onDone,
}: Readonly<{
  site: string
  name: string
  isBlocked: boolean
  replace: (value: string) => Promise<Answer>
}> &
  Done) {
  const [open, setOpen] = useState(false)
  const [typed, setTyped] = useState('')
  const [waiting, setWaiting] = useState(false)
  const word = fieldWord(name)
  // A word stands against the Chinese before it, a bare name apart from it.
  const spaced = word === name ? ` ${name}` : word
  const submit = async () => {
    setTyped('')
    setWaiting(true)
    const answer = await sent(() => replace(typed))
    setWaiting(false)
    if (answer.outcome === 'succeeded') setOpen(false)
    onDone(keptNotice(answer))
  }
  return (
    <Disclosure label={`换一个${spaced}`} open={open} onOpenChange={setOpen}>
      <form
        className="browser-page-replace"
        onSubmit={event => {
          event.preventDefault()
          if (!waiting && !isBlocked && typed !== '') void submit()
        }}
      >
        <Input
          type="password"
          autoComplete="off"
          aria-label={`${site} 的新${spaced}`}
          value={typed}
          readOnly={waiting}
          onChange={event => setTyped(event.target.value)}
        />
        <Button type="submit" disabled={typed === ''} aria-busy={waiting}>
          替换
        </Button>
      </form>
    </Disclosure>
  )
}

function Site({ site, how, usedAt }: BrowserSiteView) {
  return (
    <li className="browser-tab-row" {...browserLoginSite.props}>
      <div className="browser-tab-head">
        <span className="browser-tab-title">{site}</span>
      </div>
      <div className="browser-tab-meta">
        <span className="browser-tab-site">{how === 'used' ? '你登录或操作过' : '打开过'}</span>
        {usedAt === undefined ? null : (
          <Ago at={encodeInstant(usedAt)} className="browser-tab-site" />
        )}
      </div>
    </li>
  )
}

function LoginState({ client, tenant, watch }: Reach) {
  const title = useId()
  const [read, again] = useReadAgain(watch, async () =>
    sitesRead(await sent(() => client['list-sites']({ tenant }))),
  )
  const trigger = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const [waiting, setWaiting] = useState(false)
  const [cleared, setCleared] = useState<number | undefined>(undefined)
  const [notice, setNotice] = useState<NoticeFact | null>(null)
  const clear = async () => {
    setWaiting(true)
    const answer = await sent(() => client['clear-identity']({ tenant }))
    setWaiting(false)
    setOpen(false)
    setCleared(answer.outcome === 'succeeded' ? Date.now() : undefined)
    setNotice(clearNotice(answer))
    again()
  }
  return (
    <section className="browser-page-block" aria-labelledby={title} {...browserLoginState.props}>
      <h3 id={title} className="browser-page-title">
        登录状态
      </h3>
      <p className="browser-page-hint">
        设置里浏览器的「登录状态」选了这个账户共用时，你的各个会话共用一份网站的登录状态。登录还作不作数，由网站自己定。清除之后，各网站都要重新登录。
      </p>
      <ReadBlock read={read} onRetry={again}>
        {({ own, others }) => (
          <>
            {own.length === 0 ? (
              <EmptyState
                icon={ContactIcon}
                title="你在 agent 的浏览器里登录过的网站会出现在这里"
              />
            ) : (
              <ul className="browser-tab-list">
                {own.map(site => (
                  <Site key={site.site} {...site} />
                ))}
              </ul>
            )}
            {others.length === 0 ? null : (
              <Disclosure label={`另有 ${String(others.length)} 个网站留着数据`}>
                <p className="browser-page-hint">
                  没有你登录或操作过的记录，多半是网页里带来的广告与统计：{others.join('、')}
                </p>
              </Disclosure>
            )}
          </>
        )}
      </ReadBlock>
      <div className="browser-tab-head">
        <Button ref={trigger} variant="outline" onClick={() => setOpen(true)}>
          <DeleteIcon aria-hidden="true" />
          清除登录状态
        </Button>
        <SaveReceipt at={cleared} />
      </div>
      <ImpactPanel
        open={open}
        onOpenChange={setOpen}
        title="清除登录状态"
        affected="这个账户的所有会话：浏览器里各网站的登录都会退出"
        kept="记住的账号还在，agent 下次登录时照常用它们"
        confirmLabel="清除"
        tone="danger"
        pending={waiting}
        onConfirm={() => void clear()}
        returnFocus={() => trigger.current}
      />
      {notice === null ? null : <NoticeLine notice={notice} />}
    </section>
  )
}

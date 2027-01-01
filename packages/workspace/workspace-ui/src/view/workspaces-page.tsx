import { readTenantText, type TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  AddIcon,
  BackIcon,
  Button,
  EmptyState,
  Field,
  FolderIcon,
  IconButton,
  InlineConfirm,
  InlineNotice,
  Input,
  ListReadingDirectory,
  ListReadingMain,
  ListReadingPage,
  ListReadingRow,
  ListReadingWorkspace,
  LoadingIndicator,
  LoadingState,
  ReadingDocument,
  ReadingState,
  ReadingToolbar,
  RetryIcon,
  Section,
  Switch,
} from '@omne-harness/ui-kit'
import type {
  WorkspaceInstanceBody,
  WorkspaceProtocol,
  WorkspaceSummaryBody,
  WorkspaceViewBody,
} from '@omne-harness/workspace-protocol'
import { useEffect, useId, useRef, useState, type JSX } from 'react'
import {
  workspaceDetail,
  workspaceInstance,
  workspaceItem,
  workspaceList,
  workspacePage,
  workspaceRegister,
} from '../parts.ts'
import { commit, recheck, type CommitName, type Pending, type Told } from '../model/commits.ts'
import { CopiesSection, type CopiesDoing } from './copies-section.tsx'
import {
  availabilityText,
  directoryName,
  isNoCopy,
  readRefusal,
  standingText,
} from '../model/words.ts'

type Client = ClientOf<WorkspaceProtocol>
type Answer = Readonly<{ outcome: string; body?: unknown }>
type Read<T> =
  | Readonly<{ kind: 'unread' }>
  | Readonly<{ kind: 'read'; value: T }>
  | Readonly<{ kind: 'unreadable'; reason: string }>

/** What registering a directory does, written where a person registers one. */
export const REGISTER_HINT =
  '登记一个目录，只是让它成为工作区：管谁能在这里工作、能不能读它的来源。' +
  '它不拦原本就能做的文件读写；命令在这个目录之外读写，也不归它管。'

/** What the switch does, and where it stops, written beside it. */
export const RULES_HINT =
  '打开后，你的对话不管在哪儿干活，都照这里的 AGENTS.md 办；许不许、要谁点头，和别处说法不一样时取更严的。' +
  '没挂着它时，agent 会知道少了它。这只是说给 agent 听，拦不住；绝不许做的，到权限里设成禁止。'

const TITLE = '工作区'
const DESCRIPTION = '工作区是服务端机器上登记过的目录。'
const UNREAD = { kind: 'unread' } as const

const answered = <T,>(answer: Answer, pick: (body: unknown) => T): Read<T> =>
  answer.outcome === 'succeeded'
    ? { kind: 'read', value: pick(answer.body) }
    : { kind: 'unreadable', reason: readRefusal(answer.outcome) }

/** Reads again whenever `key` changes; a value already read stays shown until the next one is in. */
function useRead<T>(read: () => Promise<Read<T>>, key: string): Read<T> {
  const [state, set] = useState<Read<T>>(UNREAD)
  useEffect(() => {
    let live = true
    read().then(
      next => live && set(next),
      () => live && set({ kind: 'unreadable', reason: '连不上服务' }),
    )
    return () => {
      live = false
    }
  }, [key])
  return state
}

/** One commit at a time: a press while one is on its way is not sent again, and only the one sent says it waits. */
function useCommits(client: Client, changed: () => void) {
  const [busy, setBusy] = useState<CommitName | null>(null)
  const [told, setTold] = useState<Told | null>(null)
  const sending = useRef(false)
  const run = async (name: CommitName, next: () => Promise<Told>): Promise<Told | null> => {
    if (sending.current) return null
    sending.current = true
    setBusy(name)
    try {
      const result = await next()
      setTold(result)
      if (result.changed) changed()
      return result
    } finally {
      sending.current = false
      setBusy(null)
    }
  }
  const send = (pending: Pending) => run(pending.name, () => commit(client, pending))
  const again = (pending: Pending) => run(pending.name, () => recheck(client, pending))
  return { busy, told, send, again }
}

export type WorkspacesPageProps = Readonly<{
  client: Client
  tenant: string
  newId?: () => string
  /** Told after each commit that changed the workspaces, so lists elsewhere are read again. */
  onChange?: () => void
  copies?: CopiesDoing
}>

export function WorkspacesPage({
  client,
  tenant,
  newId = () => crypto.randomUUID(),
  onChange = () => {},
  copies,
}: WorkspacesPageProps): JSX.Element {
  const owner = readTenantText(tenant)
  if (owner === undefined)
    return (
      <ListReadingPage
        title={TITLE}
        description={DESCRIPTION}
        detail={false}
        {...workspacePage.props}
      >
        <ReadingState>
          <InlineNotice tone="danger">读不出当前账户，这一页打不开。重新登录再试。</InlineNotice>
        </ReadingState>
      </ListReadingPage>
    )
  return (
    <Workspaces
      key={tenant}
      client={client}
      tenant={owner}
      newId={newId}
      onChange={onChange}
      copies={copies}
    />
  )
}

type Row = Readonly<{ summary: WorkspaceSummaryBody; address: string | null }>

const nameOf = (row: Row): string =>
  row.address === null ? row.summary.workspace : directoryName(row.address)

async function readRows(client: Client, tenant: TenantId): Promise<Read<readonly Row[]>> {
  const listed = answered(
    await client.list({ tenant }),
    body => (body as { workspaces: readonly WorkspaceSummaryBody[] }).workspaces,
  )
  if (listed.kind !== 'read') return listed
  const rows = await Promise.all(
    listed.value.map(async (summary): Promise<Row> => {
      const described = await client
        .describe({ tenant, workspace: summary.workspace })
        .catch(() => ({ outcome: 'unsent' }) as Answer)
      const view = described.outcome === 'succeeded' ? (described.body as WorkspaceViewBody) : null
      return { summary, address: view?.instances[0]?.address ?? null }
    }),
  )
  return { kind: 'read', value: rows }
}

type Props = Readonly<{
  client: Client
  tenant: TenantId
  newId: () => string
  onChange: () => void
  copies: CopiesDoing | undefined
}>

type Opened =
  | Readonly<{ kind: 'none' }>
  | Readonly<{ kind: 'register' }>
  | Readonly<{ kind: 'workspace'; row: Row }>

function Workspaces({ client, tenant, newId, onChange, copies }: Props): JSX.Element {
  const [round, reread] = useState(0)
  const [opened, open] = useState<Opened>({ kind: 'none' })
  const changed = () => {
    reread(value => value + 1)
    onChange()
  }
  const list = useRead(() => readRows(client, tenant), String(round))
  const empty = list.kind === 'read' && list.value.length === 0
  const registering = opened.kind === 'register' || (opened.kind === 'none' && empty)
  const showing = opened.kind === 'workspace' ? opened.row : null
  const detail = showing !== null || opened.kind === 'register'
  const back = () => open({ kind: 'none' })
  return (
    <ListReadingPage
      title={TITLE}
      description={DESCRIPTION}
      detail={detail}
      {...workspacePage.props}
      actions={
        <Button disabled={registering} onClick={() => open({ kind: 'register' })}>
          <AddIcon aria-hidden="true" />
          登记目录
        </Button>
      }
    >
      <ListReadingWorkspace detail={detail} empty={empty}>
        <ListReadingDirectory {...workspaceList.props}>
          <WorkspaceRows
            list={list}
            shown={showing?.summary.workspace ?? null}
            onShow={row => open({ kind: 'workspace', row })}
          />
        </ListReadingDirectory>
        <ListReadingMain reading={registering ? 'register' : (showing?.summary.workspace ?? null)}>
          {registering ? (
            <Register
              client={client}
              tenant={tenant}
              newId={newId}
              changed={changed}
              onRegistered={() => open({ kind: 'register' })}
              onBack={empty ? undefined : back}
            />
          ) : showing === null ? (
            <ReadingState>
              <EmptyState icon={FolderIcon} title="选一个工作区，看它的目录与参与。" />
            </ReadingState>
          ) : (
            <WorkspaceDetail
              key={showing.summary.workspace}
              client={client}
              tenant={tenant}
              row={showing}
              round={round}
              changed={changed}
              newId={newId}
              onBack={back}
              copies={copies}
            />
          )}
        </ListReadingMain>
      </ListReadingWorkspace>
    </ListReadingPage>
  )
}

function ToldLine({
  told,
  onAgain,
}: Readonly<{ told: Told; onAgain: (pending: Pending) => void }>): JSX.Element | null {
  const { pending } = told
  if (told.text === null) return null
  return (
    <InlineNotice
      tone={told.tone}
      role="status"
      {...(pending === null
        ? {}
        : { action: { label: '再确认一次', onClick: () => onAgain(pending), icon: RetryIcon } })}
    >
      {told.text}
    </InlineNotice>
  )
}

function WorkspaceRows({
  list,
  shown,
  onShow,
}: Readonly<{
  list: Read<readonly Row[]>
  shown: string | null
  onShow: (row: Row) => void
}>): JSX.Element {
  if (list.kind === 'unread') return <LoadingState label="正在读取工作区" />
  if (list.kind === 'unreadable')
    return <InlineNotice tone="neutral">列不出：{list.reason}</InlineNotice>
  if (list.value.length === 0)
    return <EmptyState icon={FolderIcon} title="登记过的目录会列在这里。" />
  return (
    <>
      {list.value.map(row => (
        <ListReadingRow
          key={row.summary.workspace}
          {...workspaceItem.props}
          mark={<FolderIcon />}
          title={nameOf(row)}
          facts={row.address ?? undefined}
          time={standingText(row.summary.standing)}
          selected={row.summary.workspace === shown}
          onSelect={() => onShow(row)}
        />
      ))}
    </>
  )
}

function BackToList({ onBack }: Readonly<{ onBack: () => void }>): JSX.Element {
  return (
    <IconButton label="回到列表" onClick={onBack}>
      <BackIcon aria-hidden="true" />
    </IconButton>
  )
}

function Register({
  client,
  tenant,
  newId,
  changed,
  onRegistered,
  onBack,
}: Readonly<{
  client: Client
  tenant: TenantId
  newId: () => string
  changed: () => void
  onRegistered: () => void
  onBack: (() => void) | undefined
}>): JSX.Element {
  const [address, setAddress] = useState('')
  const { busy, told, send, again } = useCommits(client, changed)
  const register = async () => {
    if (address.trim() === '') return
    const result = await send({ name: 'register', body: { tenant, operation: newId(), address } })
    if (result?.changed !== true) return
    setAddress('')
    onRegistered()
  }
  return (
    <>
      <ReadingToolbar
        name="登记目录"
        {...(onBack === undefined ? {} : { back: <BackToList onBack={onBack} /> })}
      />
      <ReadingDocument>
        <form
          className="workspace-form"
          {...workspaceRegister.props}
          onSubmit={event => {
            event.preventDefault()
            void register()
          }}
        >
          <Field id="workspace-register-address" label="要登记的目录" hint={REGISTER_HINT}>
            <Input
              id="workspace-register-address"
              value={address}
              onChange={event => setAddress(event.target.value)}
            />
          </Field>
          <div className="workspace-actions">
            <Button
              type="submit"
              disabled={address.trim() === ''}
              aria-busy={busy === 'register' || undefined}
            >
              {busy === 'register' && <LoadingIndicator size="sm" />}
              登记
            </Button>
          </div>
          {told === null ? null : <ToldLine told={told} onAgain={pending => void again(pending)} />}
        </form>
      </ReadingDocument>
    </>
  )
}

function nameOfInstance(view: Read<WorkspaceViewBody>, id: string): string | null {
  const found =
    view.kind === 'read' ? view.value.instances.find(each => each.instance === id) : null
  return found == null ? null : directoryName(found.address)
}

/** Whether an instance can be worked in, said only when it cannot or is not known. */
function Availability({
  instance,
}: Readonly<{ instance: WorkspaceInstanceBody }>): JSX.Element | null {
  const { availability } = instance
  if (availability.kind !== 'available') return <>{availabilityText(availability)}</>
  return availability.directory === instance.address ? null : <>{availability.directory}</>
}

type OfWorkspace = Readonly<{ client: Client; tenant: TenantId; workspace: string }>

function Directories({ view }: Readonly<{ view: Read<WorkspaceViewBody> }>): JSX.Element {
  return (
    <Section id="workspace-instances" title="目录">
      {view.kind === 'unread' ? <LoadingState label="正在读取目录" /> : null}
      {view.kind === 'unreadable' ? (
        <InlineNotice tone="neutral">看不了：{view.reason}</InlineNotice>
      ) : null}
      {view.kind === 'read' ? (
        <ul className="workspace-instances">
          {view.value.instances.filter(isNoCopy).map(instance => (
            <li key={instance.instance} {...workspaceInstance.props}>
              <span className="workspace-instance-address">{instance.address}</span>
              <span className="workspace-instance-state">
                <Availability instance={instance} />
              </span>
            </li>
          ))}
        </ul>
      ) : null}
    </Section>
  )
}

function Participation({
  client,
  tenant,
  workspace,
  changed,
  newId,
}: OfWorkspace & Readonly<{ changed: () => void; newId: () => string }>): JSX.Element {
  const [target, setTarget] = useState('')
  const [wrong, setWrong] = useState(false)
  const [asked, ask] = useState(0)
  const actions = useRef<HTMLDivElement>(null)
  const { busy, told, send, again } = useCommits(client, changed)
  // 移除 is asked afresh after each answer; the focus goes back to it rather than to the page.
  useEffect(() => {
    if (asked > 0)
      actions.current?.querySelector<HTMLElement>('.omne-inline-confirm button')?.focus()
  }, [asked])
  const change = async (name: 'grant-participation' | 'remove') => {
    if (busy !== null) return
    const other = readTenantText(target.trim())
    setWrong(other === undefined)
    if (other === undefined) return
    const result = await send({
      name,
      body: { tenant, operation: newId(), workspace, target: other },
    })
    if (name === 'remove') ask(value => value + 1)
    if (result?.changed === true) setTarget('')
  }
  return (
    <Section id="workspace-participation" title="参与">
      <div className="workspace-form">
        <Field id="workspace-target" label="对方的租户" hint="授予参与或移除的那个租户">
          <Input
            id="workspace-target"
            value={target}
            onChange={event => setTarget(event.target.value)}
          />
        </Field>
        {wrong ? <InlineNotice tone="danger">这不是一个租户标识</InlineNotice> : null}
        <div className="workspace-actions" ref={actions}>
          <Button
            aria-busy={busy === 'grant-participation' || undefined}
            onClick={() => void change('grant-participation')}
          >
            {busy === 'grant-participation' && <LoadingIndicator size="sm" />}
            授予参与
          </Button>
          <InlineConfirm
            key={asked}
            variant="outline"
            tone="default"
            confirmLabel="移除"
            consequence="移除后，对方不能再在这个工作区里工作。"
            pending={busy === 'remove'}
            onConfirm={() => void change('remove')}
          >
            移除
          </InlineConfirm>
        </div>
        {told === null ? null : <ToldLine told={told} onAgain={pending => void again(pending)} />}
      </div>
    </Section>
  )
}

/** How far its rules hold is the person's to say, for their own conversations alone. A server that does not tell has no such switch. */
function RulesReach({
  client,
  tenant,
  workspace,
  changed,
  newId,
  rules,
}: OfWorkspace &
  Readonly<{
    changed: () => void
    newId: () => string
    rules: NonNullable<WorkspaceSummaryBody['rules']>
  }>): JSX.Element {
  const { busy, told, send, again } = useCommits(client, changed)
  const [wanted, setWanted] = useState<typeof rules | null>(null)
  const id = useId()
  useEffect(() => setWanted(null), [rules])
  const change = async (everywhere: boolean) => {
    if (busy !== null) return
    const next = everywhere ? 'everywhere' : 'own-files'
    setWanted(next)
    const body = { tenant, operation: newId(), workspace, rules: next } as const
    const result = await send({ name: 'set-rules-reach', body })
    if (result?.changed !== true) setWanted(null)
  }
  return (
    <Section id="workspace-rules" title="规矩">
      <div className="workspace-form">
        <div className="workspace-rules">
          <label htmlFor={id}>这里的规矩处处算数</label>
          <Switch
            id={id}
            checked={(wanted ?? rules) === 'everywhere'}
            aria-describedby={`${id}-says`}
            aria-busy={busy !== null || undefined}
            onCheckedChange={on => void change(on)}
          />
        </div>
        <p id={`${id}-says`} className="workspace-rules-says">
          {RULES_HINT}
        </p>
        {told === null ? null : <ToldLine told={told} onAgain={pending => void again(pending)} />}
      </div>
    </Section>
  )
}

function WorkspaceDetail({
  client,
  tenant,
  row,
  round,
  changed,
  newId,
  onBack,
  copies,
}: Readonly<{
  client: Client
  tenant: TenantId
  row: Row
  round: number
  changed: () => void
  newId: () => string
  onBack: () => void
  copies: CopiesDoing | undefined
}>): JSX.Element {
  const workspace = row.summary.workspace
  const view = useRead(
    async () =>
      answered(await client.describe({ tenant, workspace }), body => body as WorkspaceViewBody),
    `${workspace}:${String(round)}`,
  )
  return (
    <>
      <ReadingToolbar
        name={nameOf(row)}
        {...(row.address === null ? {} : { origin: row.address })}
        back={<BackToList onBack={onBack} />}
      />
      <ReadingDocument>
        <div className="workspace-detail" {...workspaceDetail.props}>
          <Directories view={view} />
          {copies === undefined ? null : (
            <CopiesSection
              doing={copies}
              tenant={tenant}
              workspace={workspace}
              nameOf={source => nameOfInstance(view, source) ?? nameOf(row)}
            />
          )}
          {row.summary.rules === undefined ? null : (
            <RulesReach
              key={workspace}
              {...{ client, tenant, workspace, changed, newId }}
              rules={row.summary.rules}
            />
          )}
          <Participation {...{ client, tenant, workspace, changed, newId }} />
        </div>
      </ReadingDocument>
    </>
  )
}

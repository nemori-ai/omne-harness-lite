import { Button, Disclosure, Field, InlineNotice, Input, Segmented } from '@omne-harness/ui-kit'
import { readTenantText } from '@omne-harness/public-contract'
import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type JSX,
} from 'react'
import {
  advance,
  bodyOf,
  ITEM_LABEL,
  placingsOf,
  problemsOf,
  type Auth,
  type Entered,
  type Phase,
  type Problems,
} from './create-steps.ts'
import { MCP_CATEGORY } from './mcp-page.tsx'
import { mcpCreate } from './parts.ts'
import type { McpGovernance, McpSnapshot, McpStatus, McpView } from './port.ts'

const AUTHS = [
  { value: 'none', label: '不用' },
  { value: 'static', label: '密钥' },
  { value: 'oauth', label: 'OAuth 登录' },
] as const

const EMPTY: Entered = {
  name: '',
  target: '',
  auth: 'none',
  key: '',
  clientId: '',
  clientSecret: '',
}
const EDITING: Phase = { kind: 'editing' }

export type McpCreateFormProps = Readonly<{
  governance: McpGovernance
  tenant: string
  status: McpStatus | null
}>

/** The 新建 of an MCP endpoint: name, address and how it signs in, at once; the address and the key are written right after it is made. */
export function McpCreateForm({
  governance,
  tenant,
  status,
}: McpCreateFormProps): JSX.Element | null {
  const [view, setView] = useState<McpView | null>(null)
  useEffect(() => {
    const opened = governance.open(tenant, MCP_CATEGORY)
    setView(opened)
    return opened.close
  }, [governance, tenant])
  // Once its settings are written it is asked for its actions at once: a person sees it connect.
  const connect = useCallback(
    (name: string): void => {
      const owner = readTenantText(tenant)
      if (status === null || owner === undefined) return
      void status['refresh-endpoint']({ tenant: owner, name }).catch(() => undefined)
    },
    [status, tenant],
  )
  return view === null ? null : <CreateBody view={view} connect={connect} />
}

const listedIn = (snapshot: McpSnapshot) => (name: string) =>
  snapshot.kind === 'read' && snapshot.holdings.some(each => each.name === name)

function CreateBody({
  view,
  connect,
}: {
  readonly view: McpView
  readonly connect: (name: string) => void
}): JSX.Element {
  const snapshot = useSyncExternalStore(view.subscribe, view.getSnapshot)
  const [entered, setEntered] = useState<Entered>(EMPTY)
  const [phase, setPhase] = useState<Phase>(EDITING)
  const [checked, setChecked] = useState(false)
  const id = useId()
  useEffect(() => {
    const next = advance(phase, snapshot)
    if (next.act !== undefined) {
      const { key, placing } = next.act
      if (placing.secret) view.setSecret(key, placing.value)
      else view.setValue(key, { kind: 'string', value: placing.value })
    }
    if (next.phase !== phase) setPhase(next.phase)
    if (next.phase.kind === 'placed' && phase.kind !== 'placed') {
      setEntered(EMPTY)
      setChecked(false)
      connect(next.phase.name)
    }
  }, [phase, snapshot, view, connect])
  const form = useRef<HTMLFormElement>(null)
  const busy = phase.kind === 'creating' || phase.kind === 'placing'
  const problems = problemsOf(entered, listedIn(snapshot))
  // Only what is being entered is judged: once sent, its own name is in the list.
  const shown: Problems = checked && phase.kind === 'editing' ? problems : {}
  const set = (field: keyof Entered) => (value: string) =>
    setEntered(before => ({ ...before, [field]: value }))
  const submit = (): void => {
    if (busy || snapshot.kind !== 'read') return
    setChecked(true)
    if (problems.name !== undefined || problems.target !== undefined) {
      if (phase.kind !== 'editing') setPhase(EDITING)
      const first = problems.name === undefined ? 'target' : 'name'
      form.current?.querySelector<HTMLInputElement>(`#${CSS.escape(`${id}-${first}`)}`)?.focus()
      return
    }
    const name = entered.name.trim()
    view.createFromData(name, bodyOf(entered))
    setPhase({ kind: 'creating', name, placings: placingsOf(entered), before: snapshot.creating })
  }
  return (
    <form
      ref={form}
      className="mcp-create"
      aria-label="新建 MCP 接入点"
      {...mcpCreate.props}
      onSubmit={event => event.preventDefault()}
    >
      <CheckedField
        id={`${id}-name`}
        label="名字（必填）"
        hint="小写字母、数字和短横。agent 用这个名字叫它。"
        problem={shown.name}
        value={entered.name}
        onChange={set('name')}
      />
      <CheckedField
        id={`${id}-target`}
        label="地址（必填）"
        hint="服务的 MCP 地址，一般以 /mcp 结尾。"
        problem={shown.target}
        value={entered.target}
        placeholder="https://"
        onChange={set('target')}
      />
      <div className="mcp-create-auth">
        <span className="mcp-create-label">认证</span>
        <Segmented
          label="认证"
          value={entered.auth}
          options={AUTHS}
          onValueChange={value => set('auth')(value as Auth)}
        />
      </div>
      <AuthFields id={id} entered={entered} set={set} />
      <div className="mcp-create-actions">
        <Button type="button" disabled={busy} onClick={submit}>
          新建
        </Button>
      </div>
      <PhaseLine phase={phase} snapshot={snapshot} confirm={view.confirmCreate} />
    </form>
  )
}

/** A required field: its hint, or in the same place, what is wrong with it. */
function CheckedField({
  id,
  label,
  hint,
  problem,
  value,
  placeholder,
  onChange,
}: {
  readonly id: string
  readonly label: string
  readonly hint: string
  readonly problem: string | undefined
  readonly value: string
  readonly placeholder?: string
  readonly onChange: (value: string) => void
}): JSX.Element {
  return (
    <Field id={id} label={label} {...(problem === undefined ? { hint } : {})}>
      <Input
        id={id}
        className="mcp-create-mono"
        value={value}
        autoComplete="off"
        {...(placeholder === undefined ? {} : { placeholder })}
        aria-invalid={problem !== undefined}
        {...(problem === undefined ? {} : { 'aria-describedby': `${id}-problem` })}
        onChange={event => onChange(event.target.value)}
      />
      {problem === undefined ? null : (
        <p id={`${id}-problem`} className="mcp-create-problem">
          {problem}
        </p>
      )}
    </Field>
  )
}

function AuthFields({
  id,
  entered,
  set,
}: {
  readonly id: string
  readonly entered: Entered
  readonly set: (field: keyof Entered) => (value: string) => void
}): JSX.Element | null {
  if (entered.auth === 'none')
    return <p className="mcp-create-hint">对方不要求登录，例如 DeepWiki。</p>
  if (entered.auth === 'static')
    return (
      <Field id={`${id}-key`} label="密钥" hint="只存进秘密保管，界面、日志和 agent 都看不到它。">
        <Input
          id={`${id}-key`}
          type="password"
          autoComplete="off"
          value={entered.key}
          onChange={event => set('key')(event.target.value)}
        />
      </Field>
    )
  return (
    <>
      <p className="mcp-create-hint">
        建好之后在下面它那一段点「连接」，在浏览器里同意一次，过期了会自己续。
      </p>
      <Disclosure
        label="对方要求先登记一个应用？（例如 GitHub）"
        contentClassName="mcp-create-register"
      >
        <p className="mcp-create-hint">
          在对方那里登记一个应用，回跳地址在建好之后它那一段里写着；登记得到的标识填在这里。
        </p>
        <Field id={`${id}-client`} label="客户端标识">
          <Input
            id={`${id}-client`}
            className="mcp-create-mono"
            autoComplete="off"
            value={entered.clientId}
            onChange={event => set('clientId')(event.target.value)}
          />
        </Field>
        <Field id={`${id}-client-secret`} label="客户端密钥（对方给了才填）">
          <Input
            id={`${id}-client-secret`}
            type="password"
            autoComplete="off"
            value={entered.clientSecret}
            onChange={event => set('clientSecret')(event.target.value)}
          />
        </Field>
      </Disclosure>
    </>
  )
}

const itemOf = (item: string): string => ITEM_LABEL[item] ?? item

function PhaseLine({
  phase,
  snapshot,
  confirm,
}: {
  readonly phase: Phase
  readonly snapshot: McpSnapshot
  readonly confirm: () => void
}): JSX.Element | null {
  const creating = snapshot.kind === 'read' ? snapshot.creating : undefined
  switch (phase.kind) {
    case 'editing':
      return phase.notice === undefined ? null : (
        <InlineNotice tone="danger" role="alert">
          <p>{phase.notice.text}</p>
        </InlineNotice>
      )
    case 'creating':
      return creating?.kind === 'unknown' && creating !== phase.before ? (
        <InlineNotice
          tone="unknown"
          role="status"
          {...(creating.confirming ? {} : { action: { label: '再确认一次', onClick: confirm } })}
        >
          <p>{creating.notice.text}</p>
        </InlineNotice>
      ) : (
        <p className="mcp-create-progress" role="status">{`正在加 ${phase.name}……`}</p>
      )
    case 'placing':
      return (
        <p className="mcp-create-progress" role="status">
          {`正在设 ${phase.name} 的${itemOf(phase.placings[0]?.item ?? 'target')}……`}
        </p>
      )
    case 'placed':
      return (
        <p
          className="mcp-create-receipt"
          role="status"
        >{`已加上 ${phase.name}。它在下面，连上之后列出它的动作。`}</p>
      )
    case 'stopped':
      return (
        <InlineNotice tone="danger" role="alert">
          <p>{`${phase.name} 已经加上，${itemOf(phase.item)}没设上：${phase.notice.text} 在下面 ${phase.name} 那一段里改。`}</p>
        </InlineNotice>
      )
  }
}

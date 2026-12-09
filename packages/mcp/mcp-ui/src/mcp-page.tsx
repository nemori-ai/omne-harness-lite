import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  IconButton,
  ImpactPanel,
  LoadingState,
  MoreIcon,
  NoticeLine,
  StatusPill,
  ConnectionIcon,
} from '@omne-harness/ui-kit'
import { readTenantText } from '@omne-harness/public-contract'
import { useEffect, useRef, useState, useSyncExternalStore, type JSX } from 'react'
import { EndpointConnect, useEnding } from './endpoint-connect.tsx'
import {
  EndpointActions,
  EndpointStatus,
  useEndpointChanges,
  useEndpointState,
} from './endpoint-state.tsx'
import { mcpEndpoint, mcpEndpointPermission, mcpPage } from './parts.ts'
import type {
  McpAsset,
  McpAssetAction,
  McpAssets,
  McpEndpoint,
  McpGovernance,
  McpRow,
  McpStatus,
  McpView,
} from './port.ts'

export const MCP_CATEGORY = 'mcp'

const NO_ENDPOINT = '接进来的 MCP 接入点会列在这里。'
const NO_ENDPOINT_HINT = '用「新建」填它的地址，或者在会话里让 agent 帮你接。'
const PLACED_HINT = '它由插件带来，设置与权限在那个插件的页面上。'

export type McpPageProps = Readonly<{
  governance: McpGovernance
  tenant: string
  status: McpStatus | null
  /** The endpoint the assets page points at: the page goes to it once it is listed. */
  asset?: string | undefined
}>

type Reach = Readonly<{
  view: McpView
  status: McpStatus | null
  tenant: string
  changes: number
}>

export function McpPage({ governance, tenant, status, asset }: McpPageProps): JSX.Element | null {
  const [view, setView] = useState<McpView | null>(null)
  useEffect(() => {
    const opened = governance.open(tenant, MCP_CATEGORY)
    setView(opened)
    return opened.close
  }, [governance, tenant])
  const changes = useEndpointChanges(status, tenant)
  return view === null ? null : <McpBody reach={{ view, status, tenant, changes }} asset={asset} />
}

const ENDPOINTS = Object.entries(mcpEndpoint.props)
  .map(([key, value]) => `[${key}="${value}"]`)
  .join('')

const assetOf = (assets: McpAssets, name: string): McpAsset | undefined =>
  assets.kind === 'read' ? assets.entries.find(entry => entry.row.name === name) : undefined

function McpBody({
  reach,
  asset,
}: {
  readonly reach: Reach
  readonly asset: string | undefined
}): JSX.Element {
  const { view } = reach
  const snapshot = useSyncExternalStore(view.subscribe, view.getSnapshot)
  const page = useRef<HTMLDivElement>(null)
  const removing = useRef<Readonly<{ name: string; at: number }> | null>(null)
  const holdings = snapshot.kind === 'read' ? snapshot.holdings : null
  const placed = usePlaced(reach, holdings)
  const listed =
    holdings?.some(endpoint => endpoint.name === asset) === true ||
    (asset !== undefined && placed.includes(asset))
  useEffect(() => {
    if (!listed) return
    const named = [...(page.current?.querySelectorAll<HTMLElement>(ENDPOINTS) ?? [])].find(
      section => section.getAttribute('aria-label') === asset,
    )
    named?.scrollIntoView({ block: 'start' })
    named?.querySelector<HTMLElement>('.mcp-endpoint-title')?.focus()
  }, [asset, listed])
  useEffect(() => {
    const gone = removing.current
    if (gone === null || holdings === null) return
    if (holdings.some(endpoint => endpoint.name === gone.name)) return
    removing.current = null
    const left = page.current?.querySelectorAll<HTMLElement>(ENDPOINTS) ?? []
    left[Math.min(gone.at, left.length - 1)]?.querySelector<HTMLElement>('button')?.focus()
  }, [holdings])
  const remove = (name: string): void => {
    removing.current = { name, at: holdings?.findIndex(endpoint => endpoint.name === name) ?? 0 }
    view.remove(name)
  }
  switch (snapshot.kind) {
    case 'reading':
      return <LoadingState label="正在读取 MCP 的接入点……" />
    case 'unreadable':
      return <NoticeLine notice={snapshot.notice} action={{ label: '重试', onClick: view.read }} />
    case 'read':
      return (
        <div ref={page} className="mcp-page" {...mcpPage.props}>
          {snapshot.partial ? (
            <NoticeLine
              notice={{
                kind: 'unavailable',
                text: '有的来源暂时读不到，接入点可能没列全。',
              }}
            />
          ) : snapshot.holdings.length === 0 && placed.length === 0 ? (
            <EmptyState icon={ConnectionIcon} title={NO_ENDPOINT} hint={NO_ENDPOINT_HINT} />
          ) : null}
          {snapshot.holdings.map(endpoint => (
            <Endpoint
              key={endpoint.name}
              endpoint={endpoint}
              asset={assetOf(snapshot.assets, endpoint.name)}
              reach={reach}
              remove={remove}
            />
          ))}
          {placed.map(name => (
            <PlacedEndpoint key={name} name={name} reach={reach} />
          ))}
        </div>
      )
  }
}

const isPermission = (row: McpRow): boolean => row.view.kind === 'permission'

/** The endpoints the server answers for that the tenant does not hold itself: a plugin placed them. */
function usePlaced(reach: Reach, holdings: readonly McpEndpoint[] | null): readonly string[] {
  const { status, tenant, changes } = reach
  const [names, setNames] = useState<readonly string[]>([])
  const held = holdings === null ? null : holdings.map(endpoint => endpoint.name).join('\n')
  useEffect(() => {
    const owner = readTenantText(tenant)
    const list = status?.['list-endpoints']
    if (held === null || list === undefined || owner === undefined) return
    let live = true
    const own = new Set(held.split('\n'))
    list({ tenant: owner }).then(
      answer => {
        if (!live || answer.outcome !== 'succeeded') return
        setNames(answer.body.items.map(item => item.name).filter(name => !own.has(name)))
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [status, tenant, changes, held])
  return names
}

/** A placed endpoint: its state and connecting here, its settings on the page of the plugin that placed it. */
function PlacedEndpoint({
  name,
  reach,
}: {
  readonly name: string
  readonly reach: Reach
}): JSX.Element {
  const { state, refresh, reread } = useEndpointState(
    reach.status,
    reach.tenant,
    name,
    reach.changes,
  )
  const ending = useEnding(reach.status, reach.tenant, name, state, reread)
  return (
    <section className="mcp-endpoint" aria-label={name} {...mcpEndpoint.props}>
      <div className="mcp-endpoint-head">
        <h3 className="mcp-endpoint-title" tabIndex={-1}>
          {name}
        </h3>
        {ending.disconnect === undefined ? null : (
          <AssetMenu
            name={name}
            asset={undefined}
            view={reach.view}
            remove={() => undefined}
            disconnect={ending.disconnect}
          />
        )}
      </div>
      <p className="mcp-endpoint-placed">{PLACED_HINT}</p>
      <EndpointStatus state={state} />
      <EndpointConnect
        status={reach.status}
        tenant={reach.tenant}
        name={name}
        state={state}
        reread={reread}
        ending={ending}
      />
      <EndpointActions state={state} refresh={refresh} />
    </section>
  )
}

function Endpoint({
  endpoint,
  asset,
  reach,
  remove,
}: {
  readonly endpoint: McpEndpoint
  readonly asset: McpAsset | undefined
  readonly reach: Reach
  readonly remove: (name: string) => void
}): JSX.Element {
  const { view } = reach
  const DefaultRow = view.Row
  const { state, refresh, reread } = useEndpointState(
    reach.status,
    reach.tenant,
    endpoint.name,
    reach.changes,
    endpoint.rows.map(row => row.view.revision).join(' '),
  )
  const ending = useEnding(reach.status, reach.tenant, endpoint.name, state, reread)
  const permission = endpoint.rows.filter(isPermission)
  const editable = asset !== undefined && asset.row.origin !== 'official'
  return (
    <section className="mcp-endpoint" aria-label={endpoint.name} {...mcpEndpoint.props}>
      <div className="mcp-endpoint-head">
        <h3 className="mcp-endpoint-title" tabIndex={-1}>
          {endpoint.name}
        </h3>
        {editable || ending.disconnect !== undefined ? (
          <AssetMenu
            name={endpoint.name}
            asset={editable ? asset : undefined}
            view={view}
            remove={remove}
            disconnect={ending.disconnect}
          />
        ) : null}
      </div>
      {asset?.row.enabled === false ? <StatusPill tone="neutral">已禁用</StatusPill> : null}
      {asset === undefined ? null : (
        <AssetLine action={asset.action} confirm={() => view.confirmAsset(endpoint.name)} />
      )}
      <EndpointStatus state={state} />
      <EndpointConnect
        status={reach.status}
        tenant={reach.tenant}
        name={endpoint.name}
        state={state}
        reread={reread}
        ending={ending}
      />
      {permission.length === 0 ? null : (
        <ul className="mcp-endpoint-settings" {...mcpEndpointPermission.props}>
          {permission.map(row => (
            <DefaultRow key={row.key} rowKey={row.key} />
          ))}
        </ul>
      )}
      <ul className="mcp-endpoint-settings">
        {endpoint.rows
          .filter(row => !isPermission(row))
          .map(row => (
            <DefaultRow key={row.key} rowKey={row.key} />
          ))}
      </ul>
      <EndpointActions state={state} refresh={refresh} />
    </section>
  )
}

const REMOVED = '不会保留：这个接入点和它的设置都去掉，agent 不能再调它的动作；移除不能撤销。'

const inFlight = (action: McpAssetAction): boolean =>
  action.kind === 'submitting' || action.kind === 'unknown'

/** Disable or enable at once, since it is undone the same way; removing asks once, in the impact panel, with what goes. */
function AssetMenu({
  name,
  asset,
  view,
  remove,
  disconnect,
}: {
  readonly name: string
  readonly asset: McpAsset | undefined
  readonly view: McpView
  readonly remove: (name: string) => void
  readonly disconnect: (() => void) | undefined
}): JSX.Element {
  const more = useRef<HTMLButtonElement>(null)
  const [asking, setAsking] = useState(false)
  const busy = asset !== undefined && inFlight(asset.action)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton ref={more} label="更多" size="icon-compact" disabled={busy}>
            <MoreIcon aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {disconnect === undefined ? null : (
            <DropdownMenuItem onSelect={disconnect}>断开</DropdownMenuItem>
          )}
          {asset === undefined ? null : (
            <>
              <DropdownMenuItem onSelect={() => view.setEnabled(name, !asset.row.enabled)}>
                {asset.row.enabled ? '禁用' : '启用'}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => setAsking(true)}>移除…</DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <ImpactPanel
        open={asking}
        onOpenChange={setAsking}
        title={`移除「${name}」`}
        kept={REMOVED}
        confirmLabel="确认移除"
        cancelLabel="不移除"
        tone="danger"
        returnFocus={() => more.current}
        onConfirm={() => {
          setAsking(false)
          if (asset !== undefined && !inFlight(asset.action)) remove(name)
        }}
      />
    </>
  )
}

function AssetLine({
  action,
  confirm,
}: {
  readonly action: McpAssetAction
  readonly confirm: () => void
}): JSX.Element | null {
  switch (action.kind) {
    case 'none':
    case 'submitting':
    case 'done':
      return null
    case 'refused':
      return <NoticeLine notice={action.notice} />
    case 'unknown':
      return (
        <NoticeLine
          notice={action.notice}
          action={action.confirming ? undefined : { label: '再确认一次', onClick: confirm }}
        />
      )
  }
}

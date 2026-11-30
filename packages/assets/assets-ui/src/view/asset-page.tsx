import type { AssetStandingView } from '@omne-harness/assets-protocol'
import {
  ActionTooltip,
  BackIcon,
  CodeSurface,
  Disclosure,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FactList,
  FactRow,
  IconButton,
  ImpactPanel,
  InlineNotice,
  LoadingState,
  MoreIcon,
  ReadingDocument,
  ReadingToolbar,
  Section,
  Switch,
  useSettleCue,
  NoticeLine,
  STATE_LABELS,
} from '@omne-harness/ui-kit'
import { useEffect, useRef, useState, type JSX, type KeyboardEvent, type ReactNode } from 'react'
import { NO_CHANGE, type Action, type Described } from '../model/assets-machine.ts'
import type { AssetEntry, CategoryGovernance } from '../model/governance.ts'
import { plainJson } from '../model/plain-json.ts'
import type { Row } from '../model/settings-machine.ts'
import {
  assetsAsset,
  assetsAssetActions,
  assetsAssetDetail,
  assetsAssetSettings,
  assetsAssetToolbar,
} from '../parts.ts'
import { RowView } from './setting-row.tsx'

type AssetPageProps = Readonly<{
  entry: AssetEntry
  view: CategoryGovernance
  label: string
  holding: ReactNode
  /** The settings items an item of `assets.holding` draws itself. */
  claimed: readonly string[]
  onBack: () => void
}>

const OFFICIAL_LINE = '官方 · 部署装的，不能禁用或移除。'

/** One asset on its own page: where it sits, its settings, what its category adds, then its details folded. */
export function AssetPage({
  entry,
  view,
  label,
  holding,
  claimed,
  onBack,
}: AssetPageProps): JSX.Element {
  const { row } = entry
  const title = row.summary?.title ?? row.name
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => heading.current?.focus(), [])
  const leave = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    onBack()
  }
  return (
    <section className="assets-asset" aria-label={title} onKeyDown={leave} {...assetsAsset.props}>
      <div {...assetsAssetToolbar.props}>
        <ReadingToolbar
          name={label}
          back={
            <IconButton label="回到列表" onClick={onBack}>
              <BackIcon aria-hidden="true" />
            </IconButton>
          }
          {...(row.origin === 'official' && { origin: OFFICIAL_LINE })}
        >
          {row.origin === 'official' ? undefined : <AssetActions entry={entry} view={view} />}
        </ReadingToolbar>
      </div>
      <ReadingDocument>
        <h2 ref={heading} className="assets-asset-title" tabIndex={-1} data-initial-focus="">
          {title}
        </h2>
        {row.summary !== null && row.summary.description !== '' && (
          <p className="assets-asset-description">{row.summary.description}</p>
        )}
        <ActionLine action={entry.action} confirm={() => view.confirmAsset(row.name)} />
        <SettingsSection rows={entry.settings} claimed={claimed} view={view} />
        <div className="assets-holding-slot">{holding}</div>
        <div {...assetsAssetDetail.props}>
          <Disclosure label="这一份的详情">
            <Detail entry={entry} view={view} />
          </Disclosure>
        </div>
      </ReadingDocument>
    </section>
  )
}

type SettingsProps = Readonly<{
  rows: readonly Row[]
  claimed: readonly string[]
  view: CategoryGovernance
}>

// The section goes when every setting of the asset is drawn by an item of `assets.holding`.
function SettingsSection({ rows, claimed, view }: SettingsProps) {
  const shown = rows.filter(row => !claimed.includes(row.view.item))
  if (rows.length > 0 && shown.length === 0) return null
  return (
    <Section id="assets-asset-settings" title="设置" {...assetsAssetSettings.props}>
      <Settings rows={shown} view={view} />
    </Section>
  )
}

function Settings({ rows, view }: Readonly<{ rows: readonly Row[]; view: CategoryGovernance }>) {
  if (rows.length === 0) return <p className="assets-asset-none">这一份没有可以改的设置。</p>
  return (
    <ul className="assets-settings-list">
      {rows.map(row => (
        <RowView key={row.key} row={row} driver={view} />
      ))}
    </ul>
  )
}

function Detail({ entry, view }: Readonly<{ entry: AssetEntry; view: CategoryGovernance }>) {
  const { detail } = entry
  const name = entry.row.name
  const asset =
    detail?.kind === 'read' ? detail.asset : detail?.kind === 'reading' ? detail.shown : undefined
  return (
    <>
      {detail?.kind === 'reading' && asset === undefined && (
        <LoadingState label="正在读取这一份……" />
      )}
      {detail?.kind === 'absent' && (
        <InlineNotice tone="neutral" role="status">
          <p>这一份已经不在了。</p>
        </InlineNotice>
      )}
      {detail?.kind === 'failed' && (
        <NoticeLine
          notice={detail.notice}
          action={{ label: '重试', onClick: () => view.openAsset(name) }}
        />
      )}
      {asset !== undefined && <AssetFacts asset={asset} />}
    </>
  )
}

const FILTERED: Readonly<Record<'disabled' | 'ineligible' | 'blocked', string>> = {
  disabled: '不在用：已禁用',
  ineligible: '不在用：不合这一层的使用条件',
  blocked: '不在用：被上层挡住',
}

export function standingText(standing: AssetStandingView): string {
  switch (standing.kind) {
    case 'selected':
      return '在用'
    case 'filtered':
      return standing.by === null
        ? FILTERED[standing.reason]
        : `${FILTERED[standing.reason]}（${standing.by}）`
    case 'unavailable':
      return `不在用：${LAYER_NAMES[standing.layer] ?? standing.layer}${STATE_LABELS.unreadable}`
  }
}

const LAYER_NAMES: Readonly<Record<string, string>> = {
  default: '默认层',
  organization: '组织层',
  tenant: '租户层',
}

const VERSION_SHOWN = 12

/** A version as a short mark: the digest without its algorithm, cut; the whole one is in its tooltip. */
export function shortVersion(version: string): string {
  const digest = version.includes(':') ? version.slice(version.indexOf(':') + 1) : version
  return digest.slice(0, VERSION_SHOWN)
}

const publishedBy = (publisher: NonNullable<Described['item']['publisher']>): string =>
  'session' in publisher
    ? `会话 ${publisher.session} 里的 agent`
    : publisher.kind === 'person'
      ? '人'
      : '不知道'

function AssetFacts({ asset }: Readonly<{ asset: Described }>) {
  const { item, content, standing } = asset
  return (
    <>
      <FactList>
        <FactRow term="名字">{item.name}</FactRow>
        <FactRow term="版本">
          <ActionTooltip label={item.version}>
            <span className="assets-version" tabIndex={0} aria-label={item.version}>
              {shortVersion(item.version)}
            </span>
          </ActionTooltip>
        </FactRow>
        <FactRow term="来源">{item.origin === 'official' ? '官方' : '本租户'}</FactRow>
        {item.publisher !== undefined && (
          <FactRow term="发布者">{publishedBy(item.publisher)}</FactRow>
        )}
        <FactRow term="现在能不能用">{standingText(standing)}</FactRow>
        {item.summary?.facts.map(fact => (
          <FactRow key={fact.name} term={fact.name}>
            {fact.text}
          </FactRow>
        ))}
      </FactList>
      {content.kind === 'data' ? (
        <CodeSurface
          name="原始定义"
          text={plainJson(content.body)}
          copy={{ label: '复制', copiedLabel: '已复制', failedLabel: '没有复制成' }}
        />
      ) : (
        <div className="assets-detail-content">
          <h4 className="assets-detail-heading">文件</h4>
          <ul className="assets-detail-files" aria-label="文件">
            {content.entries.map(file => (
              <li key={file.path}>
                <span>{file.path}</span>
                <span className="assets-detail-size">{`${file.bytes} 字节`}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </>
  )
}

const busy = (action: Action): boolean => action.kind === 'submitting' || action.kind === 'unknown'

/** Enabled or not is a switch with its word, as on a plugin's page; removing is rarer, in the ⋯, asked once. */
function AssetActions({ entry, view }: Readonly<{ entry: AssetEntry; view: CategoryGovernance }>) {
  const { row, action } = entry
  const title = row.summary?.title ?? row.name
  const [asking, setAsking] = useState(false)
  const standing = useRef<HTMLSpanElement>(null)
  const more = useRef<HTMLButtonElement>(null)
  useSettleCue(standing, row.enabled)
  return (
    <div className="assets-asset-actions" {...assetsAssetActions.props}>
      <span ref={standing} className="assets-asset-standing">
        {row.enabled ? '启用着' : '已禁用'}
      </span>
      <Switch
        checked={row.enabled}
        aria-label={`启用「${title}」`}
        aria-busy={busy(action)}
        onCheckedChange={on => {
          if (!busy(action)) view.setEnabled(row.name, on)
        }}
      />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton ref={more} label="更多">
            <MoreIcon aria-hidden="true" />
          </IconButton>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={() => setAsking(true)}>移除…</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <ImpactPanel
        open={asking}
        onOpenChange={setAsking}
        title={`移除「${title}」`}
        kept="不会保留：这一份的设置也随之退出；移除不能撤销。"
        confirmLabel="确认移除"
        cancelLabel="不移除"
        tone="danger"
        returnFocus={() => more.current}
        onConfirm={() => {
          setAsking(false)
          if (!busy(action)) view.remove(row.name)
        }}
      />
    </div>
  )
}

function ActionLine({ action, confirm }: Readonly<{ action: Action; confirm: () => void }>) {
  switch (action.kind) {
    case 'none':
    case 'submitting':
      return null
    case 'done':
      return action.text === NO_CHANGE ? (
        <p className="assets-asset-receipt" role="status">
          {action.text}
        </p>
      ) : null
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

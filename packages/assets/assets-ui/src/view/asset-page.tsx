import type { AssetStandingView } from '@omne-harness/assets-protocol'
import {
  ActionTooltip,
  BackIcon,
  Button,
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
  formatBytes,
  NoticeLine,
  STATE_LABELS,
} from '@omne-harness/ui-kit'
import {
  useEffect,
  useId,
  useRef,
  useState,
  type JSX,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { type Action, type Described, type Portrait } from '../model/assets-machine.ts'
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
import { PortraitLead, PortraitSections, type PortraitLinks } from './portrait-view.tsx'
import { RowView } from './setting-row.tsx'
import { bringerName, type Bringer } from './bringer.ts'

type AssetPageProps = Readonly<{
  entry: AssetEntry
  view: CategoryGovernance
  label: string
  holding: ReactNode
  /** The settings items an item of `assets.holding` draws itself. */
  claimed: readonly string[]
  onBack: () => void
  /** Goes to another asset a portrait names; without it the names are not links. */
  onFollow?: (category: string, name: string) => void
  before?: string
  brought?: Readonly<{ from: Bringer; open: (category: string, name: string) => void }>
}>

const OFFICIAL_LINE = '官方：不能禁用或移除'

const shownPortrait = (portrait: Portrait | null) =>
  portrait?.kind === 'read'
    ? portrait.portrait
    : portrait?.kind === 'reading'
      ? (portrait.shown ?? null)
      : null

/** One asset on its own page: who it is, then what can be managed of it, then what its category tells of it. */
export function AssetPage({
  entry,
  view,
  label,
  holding,
  claimed,
  onBack,
  onFollow,
  before,
  brought,
}: AssetPageProps): JSX.Element {
  const { row } = entry
  const title = row.summary?.title ?? row.name
  const heading = useRef<HTMLHeadingElement>(null)
  const page = useRef<HTMLElement>(null)
  useEffect(() => heading.current?.focus(), [])
  const portrait = shownPortrait(entry.portrait)
  const links: PortraitLinks = {
    ...(onFollow === undefined ? {} : { asset: onFollow }),
    setting: item => {
      const row = page.current?.querySelector<HTMLElement>(
        `[data-setting-item="${CSS.escape(item)}"]`,
      )
      row?.scrollIntoView({ block: 'center' })
      row?.focus()
    },
  }
  const leave = (event: KeyboardEvent): void => {
    if (event.key !== 'Escape' || event.defaultPrevented) return
    event.preventDefault()
    onBack()
  }
  return (
    <section
      ref={page}
      className="assets-asset"
      aria-label={title}
      onKeyDown={leave}
      {...assetsAsset.props}
    >
      <div {...assetsAssetToolbar.props}>
        <ReadingToolbar
          name={
            before === undefined ? (
              label
            ) : (
              <span className="assets-asset-trail">
                <Button variant="link" onClick={onBack}>
                  {before}
                </Button>
                <span aria-hidden="true">›</span>
                <span>{label}</span>
              </span>
            )
          }
          back={
            <IconButton
              label={before === undefined ? '回到列表' : `回到 ${before}`}
              onClick={onBack}
            >
              <BackIcon aria-hidden="true" />
            </IconButton>
          }
          {...(row.origin === 'official' && { origin: OFFICIAL_LINE })}
          {...(brought !== undefined && { origin: `来自 ${bringerName(brought.from)}` })}
        >
          {row.origin === 'official' || brought !== undefined ? undefined : (
            <AssetActions entry={entry} view={view} />
          )}
        </ReadingToolbar>
      </div>
      <ReadingDocument>
        <h2 ref={heading} className="assets-asset-title" tabIndex={-1} data-initial-focus="">
          {title}
        </h2>
        {portrait !== null ? (
          <PortraitLead portrait={portrait} links={links} />
        ) : (
          row.summary !== null &&
          row.summary.description !== '' && (
            <p className="assets-asset-description">{row.summary.description}</p>
          )
        )}
        {brought !== undefined && (
          <InlineNotice
            tone="info"
            action={{
              label: `去 ${bringerName(brought.from)}`,
              onClick: () => brought.open(brought.from.category, brought.from.name),
            }}
          >
            <p>{`这一份随 ${bringerName(brought.from)}一起启用、禁用与移除，它的设置也在那一份里。`}</p>
          </InlineNotice>
        )}
        <ActionLine action={entry.action} confirm={() => view.confirmAsset(row.name)} />
        <SettingsSection rows={entry.settings} claimed={claimed} view={view} />
        <div className="assets-holding-slot">{holding}</div>
        <PortraitArea
          portrait={entry.portrait}
          links={links}
          retry={() => view.openAsset(row.name)}
        />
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

function PortraitArea({
  portrait,
  links,
  retry,
}: Readonly<{ portrait: Portrait | null; links: PortraitLinks; retry: () => void }>) {
  const shown = shownPortrait(portrait)
  if (portrait?.kind === 'failed')
    return <NoticeLine notice={portrait.notice} action={{ label: '重试', onClick: retry }} />
  if (portrait?.kind === 'reading' && portrait.shown === undefined)
    return <LoadingState label="正在读取这一份的全貌……" />
  return shown === null ? null : <PortraitSections portrait={shown} links={links} />
}

// The section goes when the asset has no settings, or every one is drawn by an item of `assets.holding`.
function SettingsSection({ rows, claimed, view }: SettingsProps) {
  const shown = rows.filter(row => !claimed.includes(row.view.item))
  if (shown.length === 0) return null
  return (
    <Section id="assets-asset-settings" title="设置" {...assetsAssetSettings.props}>
      <Settings rows={shown} view={view} />
    </Section>
  )
}

function Settings({ rows, view }: Readonly<{ rows: readonly Row[]; view: CategoryGovernance }>) {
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
    case 'filtered': {
      if (standing.by === 'official') return '没有生效：官方也有一个叫这个名字的'
      const by = standing.by === null ? undefined : LAYER_NAMES[standing.by]
      return by === undefined ? FILTERED[standing.reason] : `${FILTERED[standing.reason]}（${by}）`
    }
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

const publishedBy = (publisher: NonNullable<Described['item']['publisher']>): string | null =>
  'session' in publisher
    ? '会话里的 agent'
    : publisher.kind !== 'person'
      ? null
      : publisher.through === undefined
        ? '人'
        : `人，经${publisher.through}`

function AssetFacts({ asset }: Readonly<{ asset: Described }>) {
  const { item, content, standing } = asset
  const publisher = item.publisher === undefined ? null : publishedBy(item.publisher)
  const takenFrom = item.publisher?.kind === 'person' ? item.publisher.takenFrom : undefined
  return (
    <>
      <FactList>
        {(item.summary?.title ?? item.name) !== item.name && (
          <FactRow term="名字">{item.name}</FactRow>
        )}
        <FactRow term="版本">
          <ActionTooltip label={item.version}>
            <span className="assets-version" tabIndex={0} aria-label={item.version}>
              {shortVersion(item.version)}
            </span>
          </ActionTooltip>
        </FactRow>
        <FactRow term="来源">{item.origin === 'official' ? '官方' : '本租户'}</FactRow>
        {publisher !== null && <FactRow term="发布者">{publisher}</FactRow>}
        {takenFrom !== undefined && <FactRow term="取自">{takenFrom}</FactRow>}
        {standing.kind !== 'selected' && (
          <FactRow term="现在能不能用">{standingText(standing)}</FactRow>
        )}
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
                <span className="assets-detail-size">{formatBytes(file.bytes)}</span>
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
  const more = useRef<HTMLButtonElement>(null)
  const switchId = useId()
  return (
    <div className="assets-asset-actions" {...assetsAssetActions.props}>
      <label htmlFor={switchId} className="assets-asset-standing">
        启用
      </label>
      <Switch
        id={switchId}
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

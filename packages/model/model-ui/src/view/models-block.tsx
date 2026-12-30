import { REASONING_EFFORTS } from '@omne-harness/model-protocol'
import {
  formatNumber,
  InlineNotice,
  Section,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
} from '@omne-harness/ui-kit'
import { useState, type JSX } from 'react'
import { modelProviderModels, modelProviderModelsRow } from '../parts.ts'
import { bodyOf, useAssetEntry, type AssetPort, type AssetView, type KeyRow } from './asset-body.ts'
import {
  MODEL_REASONING_EFFORTS,
  MODEL_SWITCHES,
  catalogOf,
  groupsOf,
  rowsOf,
  withEntry,
  withSwitch,
  type CatalogKind,
  type CatalogRow,
  type ModelRow,
  type Own,
} from './models-table.ts'

const MODALITIES: Readonly<Record<string, string>> = {
  text: '文字',
  image: '图片',
  audio: '声音',
  video: '视频',
  file: '文件',
  voice: '语音',
}
const PROVIDER_DEFAULT = 'provider-default'
const KIND_TITLES: Readonly<Record<CatalogKind, string>> = {
  llm: '聊天',
  decisions: '判定',
  live: '实时',
  generation: '生成',
  embedding: '向量',
  rerank: '重排',
}
const LOCKED: Readonly<Record<string, string>> = {
  locked: '这两项被上层锁定，这里不能改。',
}
const NOT_EDITABLE = '这一层不能改这两项。'

const modalities = (kinds: readonly string[]) =>
  kinds.map(kind => MODALITIES[kind] ?? kind).join('、')

const UNSET: Own = { kind: 'unset' }
const ownOf = (row: KeyRow): Own => (row.view.own as Own | undefined) ?? UNSET

type Wired = Readonly<{ view: AssetView; switches: KeyRow; efforts: KeyRow }>
/** The last write a row of this block made: which setting, for which model, and what it was to do. */
type Sent = Readonly<{ setting: 'switches' | 'efforts'; model: string; doing: string }>
type Lines = Readonly<{ sent: Sent | null; send: (sent: Sent) => void }>
const COLUMNS = 4

function ModelLine({
  row,
  wired,
  lines,
}: Readonly<{ row: ModelRow; wired: Wired; lines: Lines }>): JSX.Element {
  const { view, switches, efforts } = wired
  const mine = lines.sent?.model === row.model ? lines.sent : null
  // The settings machine takes no change while the row is being written or read again.
  const locked = (setting: KeyRow) =>
    setting.view.editable?.kind === 'no' ||
    setting.write?.kind === 'submitting' ||
    setting.read?.kind === 'reading'
  const pick = (value: string) => {
    lines.send({ setting: 'efforts', model: row.model, doing: '改缺省推理强度' })
    view.setValue(
      efforts.key ?? '',
      withEntry(ownOf(efforts), row.model, value === PROVIDER_DEFAULT ? undefined : value),
    )
  }
  const setting = mine === null ? null : mine.setting === 'switches' ? switches : efforts
  return (
    <>
      <TableRow {...modelProviderModelsRow.props}>
        <TableCell>
          <div className="omne-model-row-title">{row.title}</div>
          {row.title !== row.model && <div className="omne-model-row-fact">{row.model}</div>}
        </TableCell>
        <TableCell>
          <div className="omne-model-row-fact">{takesAndGives(row)}</div>
          <Limit row={row} />
        </TableCell>
        <TableCell>
          <Switch
            checked={row.on}
            disabled={locked(switches)}
            aria-label={`启用 ${row.title}`}
            onCheckedChange={on => {
              lines.send({ setting: 'switches', model: row.model, doing: on ? '启用' : '停用' })
              view.setValue(
                switches.key ?? '',
                withSwitch(ownOf(switches), row.kind, row.model, on),
              )
            }}
          />
        </TableCell>
        <TableCell>
          {row.kind !== 'llm' ? null : row.efforts.length === 0 ? (
            <span className="omne-model-row-fact">不能调推理强度</span>
          ) : (
            <>
              <Select
                value={row.effort ?? PROVIDER_DEFAULT}
                onValueChange={pick}
                disabled={locked(efforts)}
              >
                <SelectTrigger aria-label={`${row.title} 的缺省推理强度`} size="sm">
                  <SelectValue>{row.effort ?? '供应商默认'}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={PROVIDER_DEFAULT}>供应商默认</SelectItem>
                  {REASONING_EFFORTS.map(effort => (
                    <SelectItem
                      key={effort}
                      value={effort}
                      disabled={!row.efforts.includes(effort)}
                    >
                      {effort}
                      {!row.efforts.includes(effort) && (
                        <span className="omne-model-row-fact">（此型号未提供）</span>
                      )}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {row.unsupported !== undefined && (
                <div className="omne-model-row-fact">{`选过的 ${row.unsupported} 这个模型现在不支持，按供应商默认`}</div>
              )}
            </>
          )}
        </TableCell>
      </TableRow>
      {mine !== null && setting !== null && (
        <RowNotice setting={setting} view={view} title={row.title} doing={mine.doing} />
      )}
    </>
  )
}

/** What a model takes and gives; one that only reads gives no content of its own. */
function takesAndGives({ kind, input, output }: ModelRow): string {
  const takes = `收：${modalities(input)}`
  if (output.length === 0) return takes
  return `${takes} · ${kind === 'generation' ? '产出' : '发'}：${modalities(output)}`
}

/** The limit a person reads of a model, by its kind; a model that states none shows none. */
function limitOf(row: ModelRow): string | undefined {
  switch (row.kind) {
    case 'llm':
      return `窗口 ${Number.isFinite(Number(row.window)) ? formatNumber(Number(row.window), { compact: true }) : row.window}`
    case 'decisions':
      return row.maxQuestions === undefined ? undefined : `每次至多 ${row.maxQuestions} 题`
    case 'live':
      return row.maxSessionSeconds === undefined
        ? undefined
        : `单次至多 ${row.maxSessionSeconds} 秒`
    case 'generation':
      return row.maxProducts === undefined ? undefined : `一次至多 ${row.maxProducts} 份`
    case 'embedding':
      return `${row.dimensions[0] ?? ''} 维 · 一次至多 ${row.maxItems} 项`
    case 'rerank':
      return `一次至多 ${row.maxDocuments} 份`
  }
}

function Limit({ row }: Readonly<{ row: ModelRow }>): JSX.Element | null {
  const fact = limitOf(row)
  return fact === undefined ? null : <div className="omne-model-row-fact">{fact}</div>
}

// A write that did not land: the settings machine's words; an unknown one can be asked again.
function WriteNotice({
  setting,
  view,
  text,
}: Readonly<{ setting: KeyRow; view: AssetView; text?: (said: string) => string }>) {
  const { write } = setting
  if (write?.notice === undefined) return null
  const again =
    write.kind === 'unknown'
      ? { action: { label: '再确认', onClick: () => view.confirm(setting.key ?? '') } }
      : {}
  return (
    <InlineNotice
      tone={
        write.kind === 'unknown'
          ? 'unknown'
          : write.kind === 'refused' && write.notice.kind !== 'unavailable'
            ? 'danger'
            : 'caution'
      }
      {...again}
    >
      {text === undefined ? write.notice.text : text(write.notice.text)}
    </InlineNotice>
  )
}

const UNREACHED = '连不上服务，没有发出去。'

/** Under the row that made it: what was not done to which model, and why. */
function RowNotice({
  setting,
  view,
  title,
  doing,
}: Readonly<{ setting: KeyRow; view: AssetView; title: string; doing: string }>) {
  const { write } = setting
  if (write?.notice === undefined) return null
  const unreached = write.notice.kind === 'unavailable'
  const text = (said: string) =>
    write.kind === 'unknown'
      ? `${title} 的${doing}：${said}`
      : `${title} 没有${doing}：${unreached ? UNREACHED : said}`
  return (
    <TableRow className="omne-model-row-notice">
      <TableCell colSpan={COLUMNS}>
        <WriteNotice setting={setting} view={view} text={text} />
      </TableCell>
    </TableRow>
  )
}

function LockNote({ setting }: Readonly<{ setting: KeyRow }>) {
  const { editable } = setting.view
  if (editable?.kind !== 'no') return null
  return <p className="omne-model-note">{LOCKED[editable.reason ?? ''] ?? NOT_EDITABLE}</p>
}

function Block({ children }: Readonly<{ children: JSX.Element }>): JSX.Element {
  return (
    <Section id="model-provider-models" title="模型" {...modelProviderModels.props}>
      {children}
    </Section>
  )
}

type BlockProps = Readonly<{ port: AssetPort; tenant: string; category: string; name: string }>

/** The models a provider is fitted for: which are on, and the effort each takes when a session chose none. */
export function ModelsBlock({ port, tenant, category, name }: BlockProps): JSX.Element | null {
  const { view, entry } = useAssetEntry(port, tenant, category, name)
  const body = bodyOf(entry)
  if (body === undefined) return null
  const catalog = catalogOf(body)
  if (catalog === undefined)
    return (
      <Block>
        <p className="omne-model-note">读不出这家的模型目录。</p>
      </Block>
    )
  const settings = entry?.settings ?? []
  const switches = settings.find(setting => setting.view.item === MODEL_SWITCHES)
  const efforts = settings.find(setting => setting.view.item === MODEL_REASONING_EFFORTS)
  if (switches === undefined || efforts === undefined)
    return (
      <Block>
        <p className="omne-model-note">读不出这家的模型设置。</p>
      </Block>
    )
  return <ModelsTable catalog={catalog} wired={{ view, switches, efforts }} />
}

function ModelsTable({
  catalog,
  wired,
}: Readonly<{ catalog: readonly CatalogRow[]; wired: Wired }>) {
  const { view, switches, efforts } = wired
  const [sent, send] = useState<Sent | null>(null)
  const lines = { sent, send }
  return (
    <Block>
      <>
        <LockNote setting={switches} />
        {sent?.setting !== 'switches' && <WriteNotice setting={switches} view={view} />}
        {sent?.setting !== 'efforts' && <WriteNotice setting={efforts} view={view} />}
        <Table aria-label="模型">
          {groupsOf(rowsOf(catalog, ownOf(switches), ownOf(efforts))).map(group => (
            <TableBody key={group.kind} className="omne-model-group">
              <TableRow className="omne-model-group-row">
                <TableHead scope="colgroup" colSpan={COLUMNS} className="omne-model-group-title">
                  {KIND_TITLES[group.kind]}
                </TableHead>
              </TableRow>
              {group.rows.map(row => (
                <ModelLine key={row.model} row={row} wired={wired} lines={lines} />
              ))}
            </TableBody>
          ))}
        </Table>
      </>
    </Block>
  )
}

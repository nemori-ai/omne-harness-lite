import type { AssetRowView, AssetsProtocol } from '@omne-harness/assets-protocol'
import type { AssetsControlSubject } from '@omne-harness/assets-ui/cordis'
import { type JsonValue } from '@omne-harness/json-text'
import { encodeTenantText, type TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  Button,
  InlineNotice,
  LoadingState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@omne-harness/ui-kit'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { SearchConfigurationsStore } from './configurations.ts'

export type SearchConfigurationControl = AssetsControlSubject

const object = (entries: Record<string, JsonValue>): JsonValue => ({
  kind: 'object',
  entries: Object.entries(entries).map(([key, value]) => ({ key, value })),
})
const text = (value: string): JsonValue => ({ kind: 'string', value })

function member(value: JsonValue | undefined, key: string): JsonValue | undefined {
  return value?.kind === 'object'
    ? value.entries.find(entry => entry.key === key)?.value
    : undefined
}

function referenceKey(value: JsonValue | undefined): string | undefined {
  if (value === undefined) return undefined
  const fields = [
    member(value, 'tenant'),
    member(member(value, 'asset'), 'category'),
    member(member(value, 'asset'), 'name'),
    member(member(value, 'holding'), 'providerId'),
    member(member(value, 'holding'), 'definitionId'),
    member(value, 'holdingRef'),
  ]
  return fields.every(field => field?.kind === 'string')
    ? fields
        .map(field => (field?.kind === 'string' ? `${field.value.length}:${field.value}` : ''))
        .join('')
    : 'invalid'
}

export function configurationValue(row: AssetRowView, tenant: TenantId): JsonValue | undefined {
  const ref = row.settingsHolding
  if (ref === undefined) return undefined
  return object({
    tenant: text(encodeTenantText(tenant)),
    asset: object({ category: text(row.category), name: text(row.name) }),
    holding: object({ providerId: text(ref.providerId), definitionId: text(ref.definitionId) }),
    holdingRef: text(row.holding),
  })
}

type Props = Readonly<{
  client: ClientOf<AssetsProtocol>
  tenant: TenantId
  subject: SearchConfigurationControl
  open(name: string): void
}>

export function SearchConfiguration(props: Props) {
  return <TenantConfiguration key={encodeTenantText(props.tenant)} {...props} />
}

function TenantConfiguration({ client, tenant, subject, open }: Props) {
  const [store, setStore] = useState<SearchConfigurationsStore | null>(null)
  useEffect(() => {
    const opened = new SearchConfigurationsStore(client, tenant)
    setStore(opened)
    opened.start()
    return () => opened.stop()
  }, [client, tenant])
  return store === null ? (
    <LoadingState label="正在读取搜索引擎……" />
  ) : (
    <ConfigurationChoices store={store} subject={subject} open={open} />
  )
}

function ConfigurationChoices({
  store,
  subject,
  open,
}: Readonly<{
  store: SearchConfigurationsStore
  subject: SearchConfigurationControl
  open(name: string): void
}>) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const selected = referenceKey(subject.value)
  const choices = snapshot.items.map(row => {
    const value = configurationValue(row, store.tenant)
    return { row, value, key: referenceKey(value) ?? `unavailable:${row.holding}` }
  })
  const current = choices.find(choice => choice.key === selected)
  const asset =
    subject.value?.kind === 'object'
      ? subject.value.entries.find(entry => entry.key === 'asset')?.value
      : undefined
  const name =
    asset?.kind === 'object' ? asset.entries.find(entry => entry.key === 'name')?.value : undefined
  const selectedName = name?.kind === 'string' ? name.value : undefined
  const openName = current?.row.name ?? selectedName ?? (selected === undefined ? 'Exa' : undefined)
  const unavailable =
    snapshot.state !== 'reading' &&
    selected !== undefined &&
    (current === undefined || !current.row.enabled)
  return (
    <>
      <Select
        value={selected ?? 'default'}
        disabled={subject.disabled || snapshot.state !== 'ready'}
        onValueChange={key => {
          const choice = choices.find(item => item.key === key)
          if (choice?.value !== undefined && choice.row.enabled) subject.change(choice.value)
        }}
      >
        <SelectTrigger size="sm" aria-label={subject.title}>
          <SelectValue placeholder="选择搜索引擎">
            {selected === undefined
              ? '官方 Exa（默认）'
              : (current?.row.summary?.title ?? selectedName ?? '原选择不可用')}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {selected === undefined && (
            <SelectItem value="default" disabled>
              官方 Exa（默认）
            </SelectItem>
          )}
          {choices.map(({ row, key, value }) => (
            <SelectItem key={key} value={key} disabled={!row.enabled || value === undefined}>
              {row.summary?.title ?? row.name}
              {!row.enabled ? '（已禁用）' : value === undefined ? '（不可用）' : ''}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {snapshot.state === 'stale' && (
        <InlineNotice tone="caution" action={{ label: '重试', onClick: () => void store.read() }}>
          <p>搜索引擎列表暂时读不出，保留上次结果与原选择。</p>
        </InlineNotice>
      )}
      {unavailable && (
        <InlineNotice tone="caution">
          <p>原选择已不可用，尚未改选其他搜索引擎。</p>
        </InlineNotice>
      )}
      {openName !== undefined && (
        <Button variant="link" onClick={() => open(openName)}>
          打开{current?.row.summary?.title ?? openName}资产设置
        </Button>
      )}
    </>
  )
}

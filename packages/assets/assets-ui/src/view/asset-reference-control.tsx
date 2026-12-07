import type { AssetRowView, AssetsProtocol } from '@omne-harness/assets-protocol'
import type { AssetsControlSubject } from '../model/points.ts'
import { type JsonValue } from '@omne-harness/json-text'
import { encodeTenantText, type TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  IconButton,
  SettingsIcon,
  StateWord,
  InlineNotice,
  LoadingState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@omne-harness/ui-kit'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { AssetReferencesStore } from '../model/asset-reference-store.ts'

export type AssetReferenceSubject = AssetsControlSubject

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

export function assetReferenceValue(row: AssetRowView, tenant: TenantId): JsonValue | undefined {
  const ref = row.settingsHolding
  if (ref === undefined) return undefined
  return object({
    tenant: text(encodeTenantText(tenant)),
    asset: object({ category: text(row.category), name: text(row.name) }),
    holding: object({ providerId: text(ref.providerId), definitionId: text(ref.definitionId) }),
    holdingRef: text(row.holding),
  })
}

export type AssetReferenceLabels = Readonly<{
  subject: string
  placeholder: string
  default: string
  missing: string
  stale: string
  unavailable: string
}>

type Props = Readonly<{
  client: ClientOf<AssetsProtocol>
  tenant: TenantId
  subject: AssetReferenceSubject
  category: string
  defaultName: string
  labels: AssetReferenceLabels
  open(name: string): void
}>

export function AssetReferenceControl(props: Props) {
  return <TenantConfiguration key={encodeTenantText(props.tenant)} {...props} />
}

function TenantConfiguration({
  client,
  tenant,
  subject,
  open,
  category,
  defaultName,
  labels,
}: Props) {
  const [scope] = useState(tenant)
  const [store, setStore] = useState<AssetReferencesStore | null>(null)
  useEffect(() => {
    const opened = new AssetReferencesStore(client, scope, category)
    setStore(opened)
    opened.start()
    return () => opened.stop()
  }, [client, scope, category])
  return store === null ? (
    <LoadingState label={`正在读取${labels.subject}……`} />
  ) : (
    <ConfigurationChoices
      store={store}
      subject={subject}
      open={open}
      defaultName={defaultName}
      labels={labels}
    />
  )
}

function ConfigurationChoices({
  store,
  subject,
  open,
  defaultName,
  labels,
}: Readonly<{
  store: AssetReferencesStore
  defaultName: string
  labels: AssetReferenceLabels
  subject: AssetReferenceSubject
  open(name: string): void
}>) {
  const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot)
  const selected = referenceKey(subject.value)
  const choices = snapshot.items.map(row => {
    const value = assetReferenceValue(row, store.tenant)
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
  const openName =
    current?.row.name ?? selectedName ?? (selected === undefined ? defaultName : undefined)
  const unavailable =
    snapshot.state !== 'reading' &&
    selected !== undefined &&
    (current === undefined || !current.row.enabled)
  return (
    <>
      <Select
        value={selected ?? 'default'}
        disabled={subject.disabled || snapshot.state !== 'ready'}
        onOpenChange={opened => {
          if (opened) void store.read()
        }}
        onValueChange={key => {
          const choice = choices.find(item => item.key === key)
          if (choice?.value !== undefined && choice.row.enabled) subject.change(choice.value)
        }}
      >
        <SelectTrigger size="sm" aria-label={subject.title}>
          <SelectValue placeholder={labels.placeholder}>
            {selected === undefined
              ? labels.default
              : (current?.row.summary?.title ?? selectedName ?? labels.missing)}
          </SelectValue>
        </SelectTrigger>
        <SelectContent>
          {selected === undefined && (
            <SelectItem value="default" disabled>
              {labels.default}
            </SelectItem>
          )}
          {choices.map(({ row, key, value }) => (
            <SelectItem key={key} value={key} disabled={!row.enabled || value === undefined}>
              {row.summary?.title ?? row.name}
              {(!row.enabled || value === undefined) && <StateWord state="unavailable" />}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {snapshot.state === 'stale' && (
        <InlineNotice tone="caution" action={{ label: '重试', onClick: () => void store.read() }}>
          <p>{labels.stale}</p>
        </InlineNotice>
      )}
      {unavailable && (
        <InlineNotice tone="caution">
          <p>{labels.unavailable}</p>
        </InlineNotice>
      )}
      {openName !== undefined && (
        <IconButton
          label={`打开${current?.row.summary?.title ?? openName}资产设置`}
          onClick={() => open(openName)}
        >
          <SettingsIcon aria-hidden="true" />
        </IconButton>
      )}
    </>
  )
}

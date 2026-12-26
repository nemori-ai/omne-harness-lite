import type { AssetsProtocol } from '@omne-harness/assets-protocol'
import type { AttachedLayout } from '@omne-harness/shell-contract'
import { readTenantText, type TenantId } from '@omne-harness/public-contract'
import type { ClientOf } from '@omne-harness/sdk/core'
import {
  EmptyState,
  LoadingState,
  PageColumn,
  PageHeader,
  Section,
  NoticeLine,
  SettingsIcon,
  PartialNotice,
} from '@omne-harness/ui-kit'
import { useEffect, useMemo, useState, useSyncExternalStore, type JSX, type ReactNode } from 'react'
import { groupsOf } from '../model/setting-groups.ts'
import { SettingsDriver } from '../model/settings-driver.ts'
import { assetsSettingsPage, assetsSettingsPageGroup } from '../parts.ts'
import { RowView } from './setting-row.tsx'

export type SettingsPageProps = Readonly<{
  client: ClientOf<AssetsProtocol>
  tenant: string
  newId?: () => string
  personal?: (layout: AttachedLayout) => ReactNode
}>

export function SettingsPage({
  client,
  tenant: text,
  newId,
  personal,
}: SettingsPageProps): JSX.Element {
  const tenant = useMemo(() => readTenantText(text), [text])
  return (
    <PageColumn className="assets-settings" {...assetsSettingsPage.props}>
      <PageHeader title="设置" />
      {personal?.(personalSection)}
      {tenant === undefined ? (
        <NoticeLine
          notice={{ kind: 'refused', text: '认不出现在登录的是谁，设置页打不开。重新登录再试。' }}
        />
      ) : (
        <Independent client={client} tenant={tenant} newId={newId} />
      )}
    </PageColumn>
  )
}

const personalSection: AttachedLayout = entries =>
  entries.length === 0 ? null : (
    <Section id="assets-settings-personal" title="只管你自己">
      <p className="assets-group-description">记在你的账号上，换一台设备登录也一样。</p>
      <ul className="assets-settings-list">
        {entries.map(({ id, node }) => (
          <li key={id} className="assets-setting">
            {node}
          </li>
        ))}
      </ul>
    </Section>
  )

type IndependentProps = Readonly<{
  client: ClientOf<AssetsProtocol>
  tenant: TenantId
  newId: (() => string) | undefined
}>

function Independent({ client, tenant, newId }: IndependentProps): JSX.Element | null {
  const [driver, setDriver] = useState<SettingsDriver | null>(null)
  useEffect(() => {
    const opened = new SettingsDriver({
      client,
      tenant,
      scope: { kind: 'independent' },
      ...(newId === undefined ? {} : { newId }),
    })
    setDriver(opened)
    opened.readList()
    return () => opened.dispose()
  }, [client, tenant, newId])
  return driver === null ? null : <Groups driver={driver} />
}

function Groups({ driver }: { readonly driver: SettingsDriver }): JSX.Element {
  const list = useSyncExternalStore(driver.subscribe, driver.getState).list
  switch (list.kind) {
    case 'unread':
    case 'reading':
      return <LoadingState label="正在读取设置……" />
    case 'failed':
      return (
        <NoticeLine
          notice={list.notice}
          action={{ label: '重试', onClick: () => driver.readList() }}
        />
      )
    case 'read': {
      const groups = groupsOf(list.rows)
      return (
        <>
          {list.partial ? <PartialNotice /> : null}
          {groups.length === 0 ? (
            <EmptyState icon={SettingsIcon} title="不属于资产的设置会按组列在这里。" />
          ) : null}
          {groups.map((group, index) => (
            <Section
              key={group.key}
              id={`assets-settings-group-${index}`}
              title={group.title}
              {...assetsSettingsPageGroup.props}
            >
              {group.description === '' ? null : (
                <p className="assets-group-description">{group.description}</p>
              )}
              <ul className="assets-settings-list">
                {group.rows.map(row => (
                  <RowView key={row.key} row={row} driver={driver} />
                ))}
              </ul>
            </Section>
          ))}
        </>
      )
    }
  }
}

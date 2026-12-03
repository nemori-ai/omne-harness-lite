// @vitest-environment happy-dom
import { readTenantText } from '@omne-harness/public-contract'
import type { AssetsProtocol, AssetRowView } from '@omne-harness/assets-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import { StrictMode } from 'react'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { isSearchConfigurationSchema } from '../src/page/web-search/module.tsx'
import {
  SearchConfiguration,
  configurationValue,
} from '../src/page/web-search/configuration-control.tsx'

const tenant = readTenantText(
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}',
)!

const exa = {
  category: 'web-search',
  name: 'Exa',
  version: '1',
  selection: 'follow',
  enabled: true,
  holding: 'opaque',
  origin: 'official',
  summary: null,
  settingsHolding: { providerId: 'official/web-search/Exa', definitionId: 'Exa' },
} as AssetRowView
const base = {
  title: '搜索引擎',
  schema: { kind: 'object', entries: [] } as const,
  disabled: false,
  change: vi.fn(),
}
function client(rows: readonly AssetRowView[]) {
  return {
    'list-assets': vi.fn(async () => ({
      outcome: 'succeeded',
      body: { items: rows, next: null, completeness: 'complete' },
    })),
    observe: {
      'observe-assets': (_body: unknown, { signal }: { signal: AbortSignal }) =>
        (async function* () {
          await new Promise<void>(resolve =>
            signal.addEventListener('abort', () => resolve(), { once: true }),
          )
          yield undefined
        })(),
    },
  } as unknown as ClientOf<AssetsProtocol>
}
afterEach(cleanup)
Object.assign(Element.prototype, {
  animate: () => ({ cancel: () => undefined, finished: Promise.resolve() }),
})

describe('Web asset setting control', () => {
  it('only overrides the declared search-reference schema', () => {
    const schema = {
      kind: 'object',
      entries: [
        { key: 'title', value: { kind: 'string', value: 'Web search configuration' } },
        {
          key: 'properties',
          value: {
            kind: 'object',
            entries: [
              { key: 'asset', value: { kind: 'object', entries: [] } },
              { key: 'holding', value: { kind: 'object', entries: [] } },
              { key: 'holdingRef', value: { kind: 'object', entries: [] } },
              { key: 'tenant', value: { kind: 'object', entries: [] } },
            ],
          },
        },
      ],
    } as const
    expect(isSearchConfigurationSchema(schema)).toBe(true)
    expect(isSearchConfigurationSchema({ kind: 'object', entries: [] })).toBe(false)
    expect(isSearchConfigurationSchema({ ...schema, entries: [schema.entries[0]] })).toBe(false)
  })

  it('shows only engine selection and opens the exact default Exa asset', async () => {
    const open = vi.fn()
    render(
      <StrictMode>
        <SearchConfiguration
          client={client([exa])}
          tenant={tenant}
          subject={{ ...base, value: undefined }}
          open={open}
        />
      </StrictMode>,
    )
    await vi.waitFor(() =>
      expect(screen.getByRole('combobox').hasAttribute('disabled')).toBe(false),
    )
    expect(screen.getAllByRole('combobox')).toHaveLength(1)
    expect(screen.queryByRole('textbox')).toBeNull()
    await act(async () => screen.getByText('打开Exa资产设置').click())
    expect(open).toHaveBeenCalledWith('Exa')
  })
  it('keeps the original identity visible after its holding disappears', async () => {
    const choice = {
      ...exa,
      name: 'Private search',
      settingsHolding: { providerId: 'tenant/A', definitionId: 'A' },
    } as AssetRowView
    render(
      <SearchConfiguration
        client={client([exa])}
        tenant={tenant}
        subject={{ ...base, value: configurationValue(choice, tenant) }}
        open={vi.fn()}
      />,
    )
    await vi.waitFor(() =>
      expect(screen.getByText('原选择已不可用，尚未改选其他搜索引擎。')).toBeTruthy(),
    )
    expect(base.change).not.toHaveBeenCalled()
  })
  it('does not recognize another tenant selection as the local holding', async () => {
    const other = readTenantText(
      '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000002"}',
    )!
    render(
      <SearchConfiguration
        client={client([exa])}
        tenant={other}
        subject={{ ...base, value: configurationValue(exa, tenant) }}
        open={vi.fn()}
      />,
    )
    await vi.waitFor(() =>
      expect(screen.getByText('原选择已不可用，尚未改选其他搜索引擎。')).toBeTruthy(),
    )
    expect(base.change).not.toHaveBeenCalled()
  })
})

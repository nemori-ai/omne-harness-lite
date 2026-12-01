import type { McpGovernance, McpRow, McpSnapshot, McpView } from '../../src/index.ts'

export const TENANT =
  '{"organization":"org_00000000000000000000000000","account":"acc_00000000000000000000000001"}'

export function permissionRow(overrides: Partial<McpRow> = {}): McpRow {
  return {
    key: 'permission',
    read: { kind: 'read' },
    write: { kind: 'none' },
    view: { kind: 'permission', item: 'permission', revision: 'r1' },
    ...overrides,
  }
}

export const otherRow = (
  key: string,
  kind: 'ordinary' | 'secret',
  item = key,
  write: McpRow['write'] = { kind: 'none' },
  revision = 'r1',
  read: McpRow['read'] = { kind: 'read' },
): McpRow => ({
  key,
  read,
  write,
  view: { kind, item, revision },
})

export const endpoint = (name: string, rows: readonly McpRow[]) => ({ name, rows })

export function readOf(
  ...holdings: ReturnType<typeof endpoint>[]
): Extract<McpSnapshot, { kind: 'read' }> {
  return {
    kind: 'read',
    holdings,
    partial: false,
    assets: {
      kind: 'read',
      entries: holdings.map(({ name }) => ({
        row: { name, enabled: true, origin: 'customized' as const },
        action: { kind: 'none' as const },
      })),
    },
    creating: { kind: 'none' },
  }
}

export type FakeGovernance = Readonly<{
  governance: McpGovernance
  calls: string[]
  opened: string[]
  show: (next: McpSnapshot) => void
}>

export function fakeGovernance(initial: McpSnapshot): FakeGovernance {
  let snapshot = initial
  const listeners = new Set<() => void>()
  const calls: string[] = []
  const opened: string[] = []
  const view: McpView = {
    subscribe: listener => {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    getSnapshot: () => snapshot,
    read: () => void calls.push('read'),
    setValue: (key, value) => void calls.push(`setValue ${key} ${value.kind}:${value.value}`),
    setSecret: key => void calls.push(`setSecret ${key}`),
    createFromData: (name, body, options) => {
      calls.push(
        `create ${name} ${body.entries.map(entry => `${entry.key}=${entry.value.value}`).join(',')}`,
      )
      if (options.steps) calls.push(`steps ${name}`)
    },
    confirmCreate: () => void calls.push('confirmCreate'),
    finishCreate: () => void calls.push('finishCreate'),
    setEnabled: (name, enabled) => void calls.push(`setEnabled ${name} ${String(enabled)}`),
    remove: name => void calls.push(`remove ${name}`),
    confirmAsset: name => void calls.push(`confirmAsset ${name}`),
    confirm: key => void calls.push(`confirm ${key}`),
    close: () => void calls.push('close'),
    Row: ({ rowKey }) => <li data-default-row={rowKey}>{`默认部件：${rowKey}`}</li>,
  }
  return {
    governance: {
      open: (tenant, category) => {
        opened.push(`${category} ${tenant}`)
        return view
      },
    },
    calls,
    opened,
    show: next => {
      snapshot = next
      for (const listener of Array.from(listeners)) listener()
    },
  }
}

import type { McpProtocol } from '@omne-harness/mcp-protocol'
import type { ClientOf } from '@omne-harness/sdk/core'
import type { ComponentType } from 'react'

type Client = ClientOf<McpProtocol>

/** Without `observe` the page reads only when it opens and after a refresh; without connecting an OAuth endpoint shows no button. */
export type McpStatus = Pick<Client, 'read-endpoint' | 'refresh-endpoint'> &
  Partial<Pick<Client, 'begin-connect' | 'disconnect' | 'list-endpoints'>> &
  Readonly<{ observe?: Pick<Client['observe'], 'observe-endpoints'> }>

export type McpNotice = Readonly<{ kind: 'refused' | 'unavailable' | 'unknown'; text: string }>

export type McpWrite =
  | Readonly<{ kind: 'none' | 'submitting' | 'succeeded' }>
  | Readonly<{ kind: 'unknown'; confirming: boolean; notice: McpNotice }>
  | Readonly<{ kind: 'unconfirmed' | 'refused'; notice: McpNotice }>

/** One setting of an endpoint; the page draws every one with the default part `Row`. */
export type McpRow = Readonly<{
  key: string
  view: Readonly<{
    kind: 'permission' | 'ordinary' | 'secret'
    item: string
    revision: string
    /** No governance declaration interprets the permission now; `Row` draws nothing for it. */
    undeclared?: boolean
  }>
  read: Readonly<{ kind: 'read' | 'reading' | 'failed' }>
  write: McpWrite
}>

export type McpEndpoint = Readonly<{ name: string; rows: readonly McpRow[] }>

/** How the last 新建 of this category stands; the reasons are the governance port's sentences. */
export type McpCreating =
  | Readonly<{ kind: 'none' | 'sending' }>
  | Readonly<{ kind: 'unknown'; confirming: boolean; notice: McpNotice }>
  | Readonly<{ kind: 'done' }>
  | Readonly<{ kind: 'refused'; notice: McpNotice }>

/** Where the last enable, disable or remove of one endpoint stands. */
export type McpAssetAction =
  | Readonly<{ kind: 'none' | 'submitting' }>
  | Readonly<{ kind: 'unknown'; confirming: boolean; notice: McpNotice }>
  | Readonly<{ kind: 'done' }>
  | Readonly<{ kind: 'refused'; notice: McpNotice }>

/** An endpoint as an asset: whether it is in use, whether the deployment brought it, and its action. */
export type McpAsset = Readonly<{
  row: Readonly<{ name: string; enabled: boolean; origin: 'customized' | 'official' }>
  action: McpAssetAction
}>

export type McpAssets =
  | Readonly<{ kind: 'reading' }>
  | Readonly<{ kind: 'unreadable'; notice: McpNotice }>
  | Readonly<{ kind: 'read'; entries: readonly McpAsset[] }>

export type McpSnapshot =
  | Readonly<{ kind: 'reading' }>
  | Readonly<{ kind: 'unreadable'; notice: McpNotice }>
  | Readonly<{
      kind: 'read'
      holdings: readonly McpEndpoint[]
      partial: boolean
      assets: McpAssets
      creating: McpCreating
    }>

/** The only JSON the MCP page writes: a text, and the body of an endpoint, an object of texts. */
export type McpText = Readonly<{ kind: 'string'; value: string }>
export type McpBody = Readonly<{
  kind: 'object'
  entries: readonly Readonly<{ key: string; value: McpText }>[]
}>

export type McpView = Readonly<{
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => McpSnapshot
  read: () => void
  setValue: (key: string, value: McpText) => void
  setSecret: (key: string, secret: string) => void
  createFromData: (name: string, body: McpBody, options: Readonly<{ steps: boolean }>) => void
  confirmCreate: () => void
  finishCreate: () => void
  confirm: (key: string) => void
  setEnabled: (name: string, enabled: boolean) => void
  remove: (name: string) => void
  confirmAsset: (name: string) => void
  close: () => void
  Row: ComponentType<{ rowKey: string }>
}>

export type McpGovernance = Readonly<{
  open: (tenantText: string, category: string) => McpView
}>

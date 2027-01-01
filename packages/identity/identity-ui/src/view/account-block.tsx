import { useSyncExternalStore } from 'react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  ICONS,
  IconButton,
  InlineNotice,
  LoadingIndicator,
} from '@omne-harness/ui-kit'
import type { AccountModel, AccountState } from '../model/account.ts'
import type { BoundAccounts } from '../model/bound-accounts.ts'
import { identityAccount, identityAccountControl, identityAccountRail } from '../parts.ts'

const SURFACE_TEXT = '账号'

/** The same glyph the shell draws for an account by name: a person. */
const AccountGlyph = ICONS['contact']

const glyph = AccountGlyph === undefined ? null : <AccountGlyph aria-hidden="true" />

function useAccountState(model: AccountModel): AccountState {
  return useSyncExternalStore(model.subscribe, model.current)
}

/** The control's hint: the reason when the tenant could not be read, else the word for the account. */
function hintOf(state: AccountState): string {
  return state.kind === 'failed' ? state.text : SURFACE_TEXT
}

/** What the person bound elsewhere, each to be taken off here; read while the menu is open. */
function BoundItems({ bound }: { bound: BoundAccounts }) {
  const { accounts } = useSyncExternalStore(bound.subscribe, bound.getState)
  return accounts.map(({ platform, account }) => (
    <DropdownMenuItem key={platform} onSelect={() => void bound.takesOff(platform)}>
      {`解绑 ${platform} 上的账号 ${account}`}
    </DropdownMenuItem>
  ))
}

function AccountMenu(props: {
  bound: BoundAccounts
  side: 'top' | 'right'
  state: AccountState
  logout: () => void
  retry?: (() => void) | undefined
}) {
  return (
    <DropdownMenuContent side={props.side} align={props.side === 'top' ? 'start' : 'end'}>
      {props.state.kind === 'failed' && props.retry !== undefined ? (
        <DropdownMenuItem onSelect={props.retry}>重试</DropdownMenuItem>
      ) : null}
      <BoundItems bound={props.bound} />
      <DropdownMenuItem onSelect={props.logout}>退出登录</DropdownMenuItem>
    </DropdownMenuContent>
  )
}

type AccountProps = Readonly<{ model: AccountModel; bound: BoundAccounts; logout: () => void }>

/** The sidebar foot's last row, left: the glyph and a neutral word until the protocol names the tenant (Q-DA02). */
export function AccountBlock(props: AccountProps) {
  const { model } = props
  const state = useAccountState(model)
  return (
    <div className="identity-account" {...identityAccount.props}>
      {state.kind === 'failed' ? (
        <InlineNotice
          tone={state.tone}
          role="status"
          action={{ label: '重试', onClick: () => model.retry() }}
          still
        >
          {state.text}
        </InlineNotice>
      ) : null}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <IconButton
            label={hintOf(state)}
            tooltipSide="top"
            size="default"
            className="identity-account-control"
            {...identityAccountControl.props}
          >
            {glyph}
            {state.kind === 'read' ? (
              <span className="identity-account-name">{SURFACE_TEXT}</span>
            ) : state.kind === 'failed' ? null : (
              <LoadingIndicator size="sm" />
            )}
          </IconButton>
        </DropdownMenuTrigger>
        <AccountMenu side="top" bound={props.bound} state={state} logout={props.logout} />
      </DropdownMenu>
    </div>
  )
}

/** The account block on the rail: one circle with the glyph and the same menu. */
export function AccountRail(props: AccountProps) {
  const { model } = props
  const state = useAccountState(model)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          label={hintOf(state)}
          tooltipSide="right"
          className="identity-account-rail"
          data-tone={state.kind === 'failed' ? state.tone : undefined}
          {...identityAccountRail.props}
        >
          {glyph}
        </IconButton>
      </DropdownMenuTrigger>
      <AccountMenu
        side="right"
        bound={props.bound}
        state={state}
        logout={props.logout}
        retry={() => model.retry()}
      />
    </DropdownMenu>
  )
}

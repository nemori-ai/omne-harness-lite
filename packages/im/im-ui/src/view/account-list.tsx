import type { ImAccountView, ImPlatformView } from '@omne-harness/im-protocol'
import {
  Button,
  Disclosure,
  IconButton,
  OpenIcon,
  SettingRow,
  StateWord,
} from '@omne-harness/ui-kit'
import type { JSX } from 'react'
import type { Bindings } from '../model/bindings.ts'
import type { ImState } from '../model/im-driver.ts'
import { COLLIDES, faultText, standingOf } from '../model/words.ts'
import { imAccount } from '../parts.ts'
import { OwnAccount } from './own-account.tsx'

export type AccountListProps = Readonly<{
  state: ImState
  onConnect: (platform: string) => void
  /** Opens the page where the person fills in what an account needs. */
  onFill: ((account: string) => void) | undefined
  bindings: Bindings | undefined
}>

function Steps({
  platform,
}: Readonly<{ platform: ImPlatformView | undefined }>): JSX.Element | null {
  if (platform === undefined || platform.steps.length === 0) return null
  return (
    <Disclosure label="密钥怎么来">
      <ol className="im-steps">
        {platform.steps.map(({ says, link }) => (
          <li key={says}>
            {link === null || !link.startsWith('https://') ? (
              says
            ) : (
              <a href={link} data-control="link" target="_blank" rel="noreferrer">
                {says}
              </a>
            )}
          </li>
        ))}
      </ol>
    </Disclosure>
  )
}

function Account({
  account,
  platform,
  onFill,
  bindings,
}: Readonly<{ account: ImAccountView; platform: ImPlatformView | undefined }> &
  Pick<AccountListProps, 'onFill' | 'bindings'>): JSX.Element {
  const lines =
    account.state === 'collides'
      ? [COLLIDES]
      : account.faults.map(each => faultText(each, platform))
  const title = platform?.title ?? account.platform
  return (
    <div className="im-account" {...imAccount.props}>
      <SettingRow
        label={title}
        hint={account.name === null ? undefined : `助理在那边叫 ${account.name}`}
      >
        <StateWord state={standingOf(account)} />
        {onFill === undefined ? null : (
          <IconButton label={`填 ${title} 要的几样`} onClick={() => onFill(account.account)}>
            <OpenIcon aria-hidden="true" />
          </IconButton>
        )}
      </SettingRow>
      {lines.length === 0 ? null : (
        <ul className="im-faults">
          {lines.map(line => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {account.state === 'fault' ? <Steps platform={platform} /> : null}
      {bindings === undefined || account.boundAs === undefined ? null : (
        <OwnAccount bindings={bindings} boundAs={account.boundAs} assistant={account.name} />
      )}
    </div>
  )
}

/** Every account there is, then every platform that has none yet. */
export function AccountList({ state, onConnect, onFill, bindings }: AccountListProps): JSX.Element {
  const { accounts, platforms, connecting } = state
  const free = platforms.filter(
    ({ platform }) => !accounts.some(account => account.platform === platform),
  )
  return (
    <>
      {accounts.map(account => (
        <Account
          key={account.account}
          account={account}
          platform={platforms.find(({ platform }) => platform === account.platform)}
          onFill={onFill}
          bindings={bindings}
        />
      ))}
      {free.map(({ platform, title }) => (
        <div key={platform} className="im-account" {...imAccount.props}>
          <SettingRow label={title} hint="接上之后，对话里说一句就能去问同事，回音会自己回来。">
            <Button disabled={connecting !== null} onClick={() => onConnect(platform)}>
              {`接上 ${title}`}
            </Button>
          </SettingRow>
        </div>
      ))}
    </>
  )
}

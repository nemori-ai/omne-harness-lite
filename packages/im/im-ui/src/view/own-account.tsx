import { Button, CopyButton, SettingRow } from '@omne-harness/ui-kit'
import { useSyncExternalStore, type JSX } from 'react'
import type { Bindings } from '../model/bindings.ts'
import { clockText } from '../model/words.ts'
import { imOwnAccount } from '../parts.ts'

export type OwnAccountProps = Readonly<{
  bindings: Bindings
  /** What an account of the person there is bound under. */
  boundAs: string
  /** What the assistant is called there: the code is sent to it. */
  assistant: string | null
}>

/** Who the person is on a platform: bound with a code they send from there, and taken off here with one press. */
export function OwnAccount({ bindings, boundAs, assistant }: OwnAccountProps): JSX.Element | null {
  const { read, accounts, code, failed } = useSyncExternalStore(
    bindings.subscribe,
    bindings.getState,
  )
  if (read === 'loading') return null
  const bound = accounts.find(({ platform }) => platform === boundAs)
  const open = code?.platform === boundAs ? code : null
  const hint =
    read === 'unavailable'
      ? '现在读不到绑没绑。'
      : bound === undefined
        ? '绑上之后，不在电脑前也能在私聊里点头；你在往来里一开口，助理就让开。'
        : `认得账号 ${bound.account} 是你。手机丢了，在这里解绑，立刻失效。`
  return (
    <div {...imOwnAccount.props}>
      <SettingRow label="你自己的账号" hint={hint}>
        {bound === undefined ? (
          <Button onClick={() => void bindings.asks(boundAs)}>
            {open === null ? '绑定' : '换一个码'}
          </Button>
        ) : (
          <Button onClick={() => void bindings.takesOff(boundAs)}>解绑</Button>
        )}
      </SettingRow>
      {open === null ? null : (
        <p className="im-code" role="status">
          {`${clockText(open.until)} 之前，把这个码私聊发给${assistant === null ? '助理' : `「${assistant}」`}：`}
          <code>{open.code}</code>
          <CopyButton
            value={open.code}
            label="复制"
            copiedLabel="复制好了"
            failedLabel="没复制上，请手动选中"
            size="icon-compact"
          />
        </p>
      )}
      {failed === null ? null : <p className="im-faults">{failed}</p>}
    </div>
  )
}

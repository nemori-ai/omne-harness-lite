import { DropdownMenuItem, DropdownMenuSeparator } from '@omne-harness/ui-kit'
import { useEffect, useState } from 'react'
import { outcomeSentence } from '../model/notices.ts'
import {
  settingKey,
  type SessionOwnSettings,
  type SwitchChoice,
  type SwitchPick,
} from '../model/session-own-settings.ts'
import { FoldedChoice, type FoldedOption } from './heading-fold.tsx'

const isPick = (value: string): value is SwitchPick =>
  value === 'outer' || value === 'on' || value === 'off'

function optionsOf({ setting, pick, outer }: SwitchChoice): readonly FoldedOption[] | null {
  const { locked, consequence } = setting
  if (locked && pick === 'outer') return null
  return [
    { value: 'outer', label: `跟随全局（${outer}）` },
    {
      value: 'on',
      label: '只对这一段打开',
      disabled: locked,
      ...(consequence === null ? {} : { detail: consequence }),
    },
    { value: 'off', label: '只对这一段关上', disabled: locked },
  ]
}

const faceOf = ({ setting, pick, now }: SwitchChoice): string =>
  setting.locked ? `${now}，上层锁定` : pick === 'outer' ? now : `${now}，只对这一段`

/** In the `⋯` of a session: each setting it can have of its own, read when the menu opens. */
export function OwnSettings({
  store,
  tenant,
  session,
  say,
}: {
  readonly store: SessionOwnSettings
  readonly tenant: string
  readonly session: string
  readonly say: (text: string) => void
}) {
  const [read, setRead] = useState<readonly SwitchChoice[] | string>([])
  useEffect(() => {
    let isShown = true
    void store.read(tenant, session).then(answer => {
      if (isShown) setRead(answer)
    })
    return () => {
      isShown = false
    }
  }, [store, tenant, session])
  if (read.length === 0) return null
  const change = ({ setting, pick }: SwitchChoice, value: string): void => {
    if (!isPick(value) || value === pick) return
    void store.set(tenant, session, setting, value).then(text => {
      if (text !== null) say(text)
    })
  }
  return (
    <>
      {typeof read === 'string' ? (
        <DropdownMenuItem disabled>
          {`这一段的设置读不到：${outcomeSentence(read)}`}
        </DropdownMenuItem>
      ) : (
        read.map(choice => (
          <FoldedChoice
            key={settingKey(choice.setting)}
            label={choice.setting.title}
            value={choice.pick}
            shown={faceOf(choice)}
            options={optionsOf(choice)}
            onPick={value => change(choice, value)}
          />
        ))
      )}
      <DropdownMenuSeparator />
    </>
  )
}

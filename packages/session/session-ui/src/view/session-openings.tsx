import type { Reader } from '@omne-harness/shell-contract'
import { Button, InlineNotice } from '@omne-harness/ui-kit'
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { outcomeSentence } from '../model/notices.ts'
import {
  settingKey,
  type GeneralSettings,
  type OwnSetting,
  type SessionOwnSettings,
  type SwitchChoice,
} from '../model/session-own-settings.ts'

type Standing = 'on' | 'off-here' | 'off-everywhere'
type Told = Readonly<{ choice: SwitchChoice; opening: string; standing: Standing }>

const isOn = ({ setting: { effective } }: SwitchChoice): boolean =>
  effective.value.kind === 'set' &&
  effective.value.value.kind === 'boolean' &&
  effective.value.value.value

/** What was off before the person came here is their own choice of before: nothing is told of it. */
function toldOf(
  choices: readonly SwitchChoice[],
  turned: ReadonlyMap<string, Standing>,
): readonly Told[] {
  return choices.flatMap(choice => {
    const { opening } = choice.setting
    const standing = isOn(choice) ? 'on' : turned.get(settingKey(choice.setting))
    return opening === undefined || standing === undefined ? [] : [{ choice, opening, standing }]
  })
}

const OFF = {
  'off-here': '在这段对话里关上了。',
  'off-everywhere': '在全部对话里都关上了，设置里随时能再打开。',
} as const

const NOT_CHANGED = '没有改成：'

/**
 * Above the composer of a session that has not begun: what a person should know before the first words of a switch the
 * session can have of its own, with the ways to turn it off there and then.
 */
export function SessionOpenings({
  store,
  general,
  tenant,
  session,
}: {
  readonly store: SessionOwnSettings
  readonly general: Reader<GeneralSettings>
  readonly tenant: string
  readonly session: string
}) {
  const everywhere = useSyncExternalStore(general.subscribe, general.get)
  const [choices, setChoices] = useState<readonly SwitchChoice[]>([])
  const [turned, setTurned] = useState<ReadonlyMap<string, Standing>>(new Map())
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const read = useCallback(() => store.read(tenant, session), [store, tenant, session])
  useEffect(() => {
    let isShown = true
    void read().then(answer => {
      // The notice is a courtesy: where the settings cannot be read, their menu says so when it is opened.
      if (isShown && typeof answer !== 'string') setChoices(answer)
    })
    return () => {
      isShown = false
    }
  }, [read])
  const change = async (
    setting: OwnSetting,
    write: () => Promise<string | null>,
    standing: Standing,
  ): Promise<void> => {
    setBusy(true)
    const said = await write()
    if (said === null) setTurned(before => new Map(before).set(settingKey(setting), standing))
    setFailure(said)
    const answer = await read()
    if (typeof answer !== 'string') setChoices(answer)
    setBusy(false)
  }
  const here = (setting: OwnSetting, pick: 'outer' | 'on' | 'off') => () =>
    store.set(tenant, session, setting, pick)
  const all =
    ({ setting }: OwnSetting, value: boolean) =>
    async () => {
      const outcome = await everywhere?.set(tenant, setting, { kind: 'boolean', value })
      return outcome == null ? null : `${NOT_CHANGED}${outcomeSentence(outcome)}`
    }
  return toldOf(choices, turned).map(({ choice: { setting }, opening, standing }) => (
    <InlineNotice
      key={settingKey(setting)}
      tone="neutral"
      still
      className="omne-session-opening"
      title={setting.title}
    >
      <p>{standing === 'on' ? opening : OFF[standing]}</p>
      {failure === null ? null : <p role="alert">{failure}</p>}
      {setting.locked ? null : (
        <div className="omne-session-opening-ways">
          {standing === 'on' ? (
            <>
              <Button
                size="compact"
                variant="outline"
                disabled={busy}
                onClick={() => void change(setting, here(setting, 'off'), 'off-here')}
              >
                这段对话关上
              </Button>
              {everywhere === undefined ? null : (
                <Button
                  size="compact"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => void change(setting, all(setting, false), 'off-everywhere')}
                >
                  全部对话都关上
                </Button>
              )}
            </>
          ) : (
            <Button
              size="compact"
              variant="ghost"
              disabled={busy}
              onClick={() =>
                void change(
                  setting,
                  standing === 'off-here' ? here(setting, 'outer') : all(setting, true),
                  'on',
                )
              }
            >
              再打开
            </Button>
          )}
        </div>
      )}
    </InlineNotice>
  ))
}

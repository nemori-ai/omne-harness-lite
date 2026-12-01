import { ReadBlock, Section, SettingRow, Switch } from '@omne-harness/ui-kit'
import type { JSX, ReactNode } from 'react'
import {
  attachmentOf,
  ceilingLanding,
  shownCeilingOf,
  type Ceiling,
} from '../model/preferences-machine.ts'
import { AGENT_POSTS_SOURCE } from '../model/sessions.ts'
import { countOf, durationOf, durationText } from '../model/strategy-form.ts'
import { notificationCeiling } from '../parts.ts'
import { Landed } from './landed.tsx'
import { blockReadOf, type PaneProps } from './pane.ts'
import { DraftField } from './strategy-field.tsx'

const POST = 'post'
const AT_LEAST_ONE = '要写一个大于 0 的整数'
const NEW_CEILING: Ceiling = { windowMs: 3_600_000, max: 4 }
const NOT_PICKING = (): void => undefined

const ceilingText = (ceiling: Ceiling | null): string =>
  ceiling === null
    ? '没有上界'
    : `每 ${durationText(ceiling.windowMs, 'minutes')} 分钟至多叫醒 ${ceiling.max} 次`

/** The wake ceiling the owner sets for one entrusted agent, picked by its session; not drawn without a session interface. */
export function CeilingSection(props: PaneProps): JSX.Element | null {
  const { driver, state } = props
  const shown = shownCeilingOf(state)
  let absent = false
  const subject = (picked: string | null, pick: (ref: string) => void) => ({
    tenant: props.tenant,
    type: POST,
    picked,
    pick,
  })
  const picking = props.picker(
    AGENT_POSTS_SOURCE,
    subject(null, ref => driver.pickAgent(ref)),
    () => {
      absent = true
      return null
    },
  )
  if (absent) return null
  return (
    <Section id="notification-ceiling" title="给 agent 的叫醒上界" {...notificationCeiling.props}>
      <div className="notification-ceiling-pick">{picking}</div>
      {shown !== null && (
        <Agent
          {...props}
          shown={shown}
          name={props.picker(AGENT_POSTS_SOURCE, subject(shown.ref, NOT_PICKING), () => shown.ref)}
        />
      )}
    </Section>
  )
}

type Shown = NonNullable<ReturnType<typeof shownCeilingOf>>

function Agent(props: PaneProps & { shown: Shown; name: ReactNode }): JSX.Element {
  const { driver, state, shown } = props
  const { ref, ceiling } = shown
  const held = attachmentOf(state, ceilingLanding(ref))
  const busy = held?.kind === 'pending'
  const put = (next: Ceiling | null) => driver.write({ kind: 'ceiling', agent: ref, ceiling: next })
  return (
    <div className="notification-ceiling-agent">
      <p className="notification-ceiling-name">{props.name}</p>
      <ReadBlock read={blockReadOf(shown.read)} onRetry={() => driver.retryAgent()}>
        {() => (
          <>
            <Landed held={held} />
            <p className="notification-ceiling-now">{ceilingText(ceiling)}</p>
            <fieldset className="notification-ceiling-form" disabled={busy} aria-busy={busy}>
              <SettingRow label="限制叫醒次数" controlId="notification-ceiling-switch">
                <Switch
                  id="notification-ceiling-switch"
                  checked={ceiling !== null}
                  onCheckedChange={on => put(on ? NEW_CEILING : null)}
                />
              </SettingRow>
              {ceiling !== null && (
                <div className="notification-ceiling-fields">
                  <DraftField
                    id="notification-ceiling-window"
                    label="窗口（分钟）"
                    text={durationText(ceiling.windowMs, 'minutes')}
                    parse={text => durationOf(text, 'minutes', 1)}
                    wrong={AT_LEAST_ONE}
                    onCommit={windowMs => put({ ...ceiling, windowMs })}
                  />
                  <DraftField
                    id="notification-ceiling-max"
                    label="至多几次"
                    text={String(ceiling.max)}
                    parse={text => countOf(text, 1)}
                    wrong={AT_LEAST_ONE}
                    onCommit={max => put({ ...ceiling, max })}
                  />
                </div>
              )}
            </fieldset>
          </>
        )}
      </ReadBlock>
    </div>
  )
}

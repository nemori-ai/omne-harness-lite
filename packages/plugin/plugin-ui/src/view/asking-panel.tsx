import { BACK_IN_EFFECT, ITEM_WAITS, memberName } from '@omne-harness/plugin-protocol'
import { Checkbox, ImpactPanel, Label, LoadingState } from '@omne-harness/ui-kit'
import { useEffect, useState, type JSX } from 'react'
import type { PlacedMember, PluginEntry, TakenBack } from './plugin-port.ts'
import { CodeList, Reaches } from './reach-lists.tsx'

export type Asking = 'enable' | 'disable' | 'remove' | null

export type Asked = Readonly<{
  kind: Exclude<Asking, null>
  reading: boolean
  brings: readonly PlacedMember[]
  reaches: readonly string[] | undefined
  gates: PluginEntry['asking']
  alwaysAsking: PluginEntry['alwaysAsking']
  wanting: PluginEntry['wanting']
  takenBack: readonly TakenBack[] | null
  lead: string | null
  kept: string | undefined
}>

/** What enabling, disabling or removing would bring or take back, asked before it is done; while it closes, what it last asked. */
export function AskingPanel({
  open,
  asked,
  title,
  returnFocus,
  close,
  confirm,
}: Readonly<{
  open: boolean
  asked: Asked | null
  title: string
  returnFocus: () => HTMLElement | null
  close: () => void
  confirm: (allowed: readonly string[]) => void
}>): JSX.Element | null {
  const [unasked, setUnasked] = useState(true)
  const [given, setGiven] = useState<readonly string[]>([])
  useEffect(() => {
    if (!open) return
    setUnasked(true)
    setGiven([])
  }, [open])
  if (asked === null) return null
  const {
    kind: asking,
    reading,
    brings,
    reaches,
    gates,
    alwaysAsking,
    wanting,
    takenBack,
    lead,
    kept,
  } = asked
  return (
    <ImpactPanel
      open={open}
      onOpenChange={next => {
        if (!next) close()
      }}
      title={
        asking === 'enable'
          ? `启用「${title}」会装上会运行的代码`
          : asking === 'remove'
            ? `移除「${title}」`
            : `禁用「${title}」会一起收回这些`
      }
      affected={
        reading ? (
          <LoadingState
            label={asking === 'enable' ? '正在读取它会装上什么……' : '正在读取会收回什么……'}
          />
        ) : asking === 'enable' ? (
          <>
            <CodeList places={brings} />
            <Reaches hosts={reaches} />
          </>
        ) : (
          <>
            {lead !== null && <p>{lead}</p>}
            <TakenBackList lines={takenBack} />
          </>
        )
      }
      kept={kept}
      confirmLabel={
        asking === 'enable' ? '启用整份' : asking === 'remove' ? '移除整份' : '禁用整份'
      }
      cancelLabel={asking === 'enable' ? '不启用' : asking === 'remove' ? '不移除' : '不禁用'}
      tone={asking === 'remove' ? 'danger' : 'default'}
      confirmDisabled={reading}
      returnFocus={returnFocus}
      onConfirm={() => {
        confirm([...(unasked ? gates.map(gate => gate.key) : []), ...given])
        close()
      }}
    >
      {gates.length > 0 && <Unasked gates={gates} checked={unasked} change={setUnasked} />}
      {alwaysAsking.length > 0 && <AlwaysAsked gates={alwaysAsking} />}
      {wanting.length > 0 && <Wanting gates={wanting} given={given} change={setGiven} />}
    </ImpactPanel>
  )
}

/** The one place a person says yes to every gate at once; left unchecked, each asks before each call. */
function Unasked({
  gates,
  checked,
  change,
}: Readonly<{
  gates: PluginEntry['asking']
  checked: boolean
  change: (checked: boolean) => void
}>): JSX.Element {
  return (
    <section className="omne-impact-section">
      <Label>
        <Checkbox checked={checked} onCheckedChange={next => change(next === true)} />
        让它直接用这些，不逐次问我
      </Label>
      <ul className="plugin-view-taken-back" aria-label="直接用">
        {gates.map(gate => (
          <li key={gate.key}>{gate.title}</li>
        ))}
      </ul>
    </section>
  )
}

function AlwaysAsked({ gates }: Readonly<{ gates: PluginEntry['alwaysAsking'] }>): JSX.Element {
  return (
    <section className="omne-impact-section">
      <p>这几项每次都会先问你</p>
      <ul className="plugin-view-taken-back" aria-label="每次都问">
        {gates.map(gate => (
          <li key={gate.key}>{gate.title}</li>
        ))}
      </ul>
    </section>
  )
}

/** What it asks for beforehand, each its own yes and none given unless the person gives it: the rest is enabled either way. */
function Wanting({
  gates,
  given,
  change,
}: Readonly<{
  gates: PluginEntry['wanting']
  given: readonly string[]
  change: (given: readonly string[]) => void
}>): JSX.Element {
  return (
    <section className="omne-impact-section">
      <p>它还想要这些，不给也能启用</p>
      <ul className="plugin-view-taken-back" aria-label="它还想要">
        {gates.map(({ key, title, purpose }) => (
          <li key={key}>
            <Label>
              <Checkbox
                checked={given.includes(key)}
                onCheckedChange={next =>
                  change(next === true ? [...given, key] : given.filter(each => each !== key))
                }
              />
              {title}
            </Label>
            <p className="plugin-view-hint">{purpose}</p>
          </li>
        ))}
      </ul>
    </section>
  )
}

function TakenBackList({ lines }: Readonly<{ lines: readonly TakenBack[] | null }>): JSX.Element {
  if (lines === null) return <p>这一次说不出会收回什么。</p>
  if (lines.length === 0) return <p>没有要收回的。</p>
  const own = lines.filter(line => line.of === null)
  const others = lines.filter(line => line.of !== null)
  const lineKey = (line: TakenBack): string =>
    `${line.of ?? ''}\n${line.point}\n${line.key}\n${line.id ?? ''}`
  return (
    <>
      {own.length > 0 && (
        <ul className="plugin-view-taken-back" aria-label="收回">
          {own.map(line => (
            <li key={lineKey(line)}>{memberName(line)}</li>
          ))}
        </ul>
      )}
      {others.length > 0 && (
        <ul className="plugin-view-taken-back" aria-label="别的插件">
          {others.map(line => (
            <li key={lineKey(line)}>
              插件「{line.of}」的{memberName(line)}
              {line.says === BACK_IN_EFFECT
                ? '重新生效'
                : line.says === ITEM_WAITS
                  ? `等着：它的点随这一份一起走，只有这一项等着，插件「${line.of}」别的部分照常生效；点回来后再放上`
                  : `等着：它的点随这一份一起走，插件「${line.of}」整份都等着；点回来后再放上`}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

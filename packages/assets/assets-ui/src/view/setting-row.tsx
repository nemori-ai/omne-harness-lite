import type { SettingView } from '@omne-harness/assets-protocol'
import {
  Button,
  DeleteIcon,
  Disclosure,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  FactList,
  FactRow,
  IconButton,
  InlineConfirm,
  Input,
  LoadingIndicator,
  LoadingState,
  LockIcon,
  MoreIcon,
  Segmented,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  StateWord,
  Switch,
  Textarea,
  NoticeLine,
} from '@omne-harness/ui-kit'
import { writeJsonText, type JsonValue } from '@omne-harness/json-text'
import type { RenderDrawer } from '@omne-harness/shell-contract'
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentType,
  type JSX,
  type ReactNode,
} from 'react'
import type { CategoryGovernance } from '../model/governance.ts'
import type { SettingsDriver } from '../model/settings-driver.ts'
import type { Row, Sent } from '../model/settings-machine.ts'
import { bodyOfText, NUMBER } from '../model/create-body.ts'
import { alwaysAsks, ASK } from '../model/asking-gates.ts'
import { assetsControl } from '../model/points.ts'
import {
  effectiveText,
  enumLabelOf,
  heldSent,
  leadOf,
  LOCK_REASON,
  shownPick,
  shownValue,
  secretWordShown,
  sentValue,
  shownSwitch,
  sourceLine,
  undeclared,
  unsettledIn,
  waiting,
} from '../model/setting-display.ts'
import { controlOf, valueKindOf, type ValueControl } from '../model/value-control.ts'
import { assetsSetting, assetsSettingControl } from '../parts.ts'
import { ControlDrawContext } from './control-draw.ts'
import { WriteReceipt } from './write-receipt.tsx'
import { Facts, hasOwn } from './setting-facts.tsx'

type RowActions = Pick<
  SettingsDriver,
  'set' | 'setValue' | 'setSecret' | 'clear' | 'confirm' | 'retryRow'
>
type Props = { readonly row: Row; readonly driver: RowActions }

/** The row of a setting as another module draws it: bound to its governance and to the shell that draws controls. */
export function boundRow(drawer: RenderDrawer) {
  return (view: CategoryGovernance): ComponentType<{ rowKey: string }> =>
    function BoundRow({ rowKey }: { readonly rowKey: string }) {
      const snapshot = useSyncExternalStore(view.subscribe, view.getSnapshot)
      if (snapshot.kind !== 'read') return null
      const row = snapshot.holdings
        .flatMap(holding => holding.rows)
        .find(item => item.key === rowKey)
      return row === undefined ? null : (
        <ControlDrawContext.Provider value={drawer}>
          <RowView row={row} driver={view} />
        </ControlDrawContext.Provider>
      )
    }
}
type Choice = Readonly<{ value: string; label: string; description?: string }>

const SetPresent = createContext<(present: boolean) => void>(() => undefined)

const NO_CONTROL: ValueControl = { kind: 'none' }

function controlFor(view: SettingView): ValueControl {
  return view.kind === 'ordinary' ? controlOf(view.valueSchema) : NO_CONTROL
}

function choicesOf(view: SettingView, control: ValueControl): readonly Choice[] | null {
  if (view.kind === 'permission') return view.choices
  if (view.kind !== 'ordinary' || control.kind !== 'pick') return null
  return control.values.map(value => {
    const named = enumLabelOf(view, { kind: 'string', value })
    return named === undefined
      ? { value, label: value }
      : { value, label: named.title, description: named.description }
  })
}

const busyOf = (row: Row): boolean =>
  row.read.kind !== 'read' || row.write.kind === 'submitting' || row.write.kind === 'unknown'

const sentKind = (row: Row): Sent['request']['kind'] | null => heldSent(row)?.request.kind ?? null

/** What the person typed or flipped, dropped once the item is read at another revision. */
function useDraft<T>(revision: string): readonly [T | undefined, (value: T) => void] {
  const [draft, setDraft] = useState<Readonly<{ revision: string; value: T }> | null>(null)
  const value = draft !== null && draft.revision === revision ? draft.value : undefined
  return [value, (next: T) => setDraft({ revision, value: next })]
}

export function RowView({ row, driver }: Props): JSX.Element | null {
  const isSilent = undeclared(row.view) && unsettledIn(row.view) === undefined
  return isSilent ? null : <ShownRow row={row} driver={driver} />
}

function ShownRow({ row, driver }: Props): JSX.Element {
  const view = row.view
  const { title, purpose } = view.declaration
  const told = leadOf(purpose)
  const failed = row.read.kind === 'failed'
  const control = useRef<HTMLDivElement>(null)
  const cleared = useRef(false)
  const own = hasOwn(view)
  const [pressable, setPressable] = useState(false)
  useEffect(() => {
    if (own || !cleared.current) return
    cleared.current = false
    if (document.activeElement !== null && document.activeElement !== document.body) return
    focusControl(control.current)
  }, [own])
  return (
    <li
      className="assets-setting"
      data-kind={view.kind}
      data-setting-item={view.item}
      tabIndex={-1}
      {...assetsSetting.props}
    >
      <div className="assets-setting-grid">
        <div className="assets-setting-main">
          <div className="assets-setting-head">
            <h4 className="assets-setting-title">{title}</h4>
          </div>
          <p className="assets-setting-purpose">{told.lead}</p>
          <Trial view={view} />
          {failed ? null : <PickedText row={row} />}
          {failed ? null : <Unasked view={row.view} />}
        </div>
        {failed ? null : (
          <div
            ref={control}
            className="assets-setting-control"
            aria-busy={busyOf(row)}
            {...assetsSettingControl.props}
          >
            <SetPresent.Provider value={setPressable}>
              <Controls row={row} driver={driver} />
            </SetPresent.Provider>
            <Targets row={row} driver={driver} />
            <div className="assets-setting-foot">
              {pressable ? <WriteReceipt write={row.write} /> : null}
              <Source row={row} />
              <ClearMenu
                row={row}
                driver={driver}
                onClear={() => {
                  cleared.current = true
                }}
              />
            </div>
          </div>
        )}
        {failed ? null : (
          <Disclosure label="详情" className="assets-setting-detail">
            {told.rest === '' ? null : <p className="assets-setting-purpose">{told.rest}</p>}
            <FactList>
              <Facts view={view} />
            </FactList>
          </Disclosure>
        )}
        <div className="assets-setting-notice">
          {row.read.kind === 'failed' ? (
            <NoticeLine
              notice={row.read.notice}
              action={{ label: '重试', onClick: () => driver.retryRow(row.key) }}
            />
          ) : null}
          <WriteLine row={row} driver={driver} />
        </div>
      </div>
    </li>
  )
}

/** What a person knows before turning an experiment on; of one that was given up, or is not in force, why and what holds now. */
function toldOf(view: SettingView): readonly string[] {
  const unsettled = unsettledIn(view)
  if (unsettled !== undefined) return [unsettled.reason, unsettled.now]
  if (view.kind !== 'ordinary') return []
  const { experiment, retired } = view
  if (retired !== undefined) return [`这一项已经撤掉：${retired.reason}`, `现在：${retired.now}`]
  if (experiment === undefined) return []
  return [`可能的后果：${experiment.consequence}`, `何时生效：${experiment.impact}`]
}

function Trial({ view }: { readonly view: SettingView }): JSX.Element {
  return (
    <>
      {toldOf(view).map(text => (
        <p key={text} className="assets-setting-choice-text">
          {text}
        </p>
      ))}
    </>
  )
}

function PickedText({ row }: { readonly row: Row }): JSX.Element | null {
  if (row.view.editable.kind !== 'yes') return null
  const shown = shownPick(row)
  const picked = choicesOf(row.view, controlFor(row.view))?.find(choice => choice.value === shown)
  if (picked === undefined) return null
  const text =
    picked.value === ASK && alwaysAsks(row.view) ? '每次先问你，不能改成自动。' : picked.description
  return text === undefined ? null : <p className="assets-setting-choice-text">{text}</p>
}

function Targets({ row, driver }: Props): JSX.Element | null {
  const { view } = row
  if (view.kind !== 'permission' || view.targets === undefined || view.targets.length === 0)
    return null
  const labelOf = (pick: string) =>
    view.choices.find(choice => choice.value === pick)?.label ?? pick
  return (
    <FactList aria-label="逐个目标的设定">
      {view.targets.map(entry => (
        <FactRow key={entry.target} term={entry.target}>
          {labelOf(entry.pick)}
          <IconButton
            label={`撤回 ${entry.target}`}
            size="icon-compact"
            aria-busy={busyOf(row)}
            onClick={() => driver.clear(row.key, entry.target)}
          >
            <DeleteIcon />
          </IconButton>
        </FactRow>
      ))}
    </FactList>
  )
}

function Unasked({ view }: { readonly view: SettingView }): JSX.Element | null {
  if (view.kind !== 'permission' || view.unasked === undefined || view.unasked.length === 0)
    return null
  const said = view.unasked.map(({ by, target }) =>
    target === undefined ? by : `${by}（${target}）`,
  )
  return <p className="assets-setting-choice-text">这些 agent 做这件事不问你：{said.join('、')}</p>
}

/** Where the value comes from; while the item is read again apart from a write of its own, that wait. */
function Source({ row }: { readonly row: Row }): JSX.Element {
  const rereading = row.read.kind === 'reading' && heldSent(row) === null
  return rereading ? (
    <p className="assets-setting-source">
      <LoadingState label="正在读取这一项……" />
    </p>
  ) : (
    <p className="assets-setting-source">{sourceLine(row.view)}</p>
  )
}

const FOCUS_ORDER = [
  '[data-segment][aria-pressed="true"]',
  '[data-segment]',
  '[role="combobox"]',
  'input',
  'button',
]
const SEGMENTS_MOST = 4

/** After the ⋯ goes with a clear, focus lands on what now shows the value. */
function focusControl(control: HTMLElement | null): void {
  for (const selector of FOCUS_ORDER) {
    const target = control?.querySelector<HTMLElement>(`${selector}:not(:disabled)`)
    if (target !== null && target !== undefined) return target.focus({ preventScroll: true })
  }
}

function ClearMenu({
  row,
  driver,
  onClear,
}: Props & { readonly onClear: () => void }): JSX.Element | null {
  const more = useRef<HTMLButtonElement>(null)
  const arming = useRef(false)
  const view = row.view
  const isOut =
    (view.kind === 'ordinary' && view.retired !== undefined) || unsettledIn(view) !== undefined
  if ((view.editable.kind !== 'yes' && !isOut) || !hasOwn(view)) return null
  const busy = busyOf(row)
  return (
    <InlineConfirm
      className="assets-setting-clear"
      tone="default"
      undoable
      size="compact"
      confirmLabel="清除"
      consequence={`清除之后：${view.declaration.clearEffect}`}
      pending={sentKind(row) === 'clear' && waiting(row)}
      onConfirm={() => {
        if (busy) return
        onClear()
        driver.clear(row.key)
      }}
      restFocus={more}
      rest={arm => (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton ref={more} label="更多" size="icon-compact" aria-busy={busy}>
              <MoreIcon aria-hidden="true" />
            </IconButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            onCloseAutoFocus={event => {
              if (arming.current) event.preventDefault()
              arming.current = false
            }}
          >
            <DropdownMenuItem
              onSelect={() => {
                arming.current = true
                arm()
              }}
            >
              清除
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    />
  )
}

function Choices({
  title,
  choices,
  row,
  onPick,
}: {
  readonly title: string
  readonly choices: readonly Choice[]
  readonly row: Row
  readonly onPick: (value: string) => void
}): JSX.Element {
  const shown = shownPick(row)
  const pending = waiting(row) && sentKind(row) !== 'clear'
  const busy = busyOf(row)
  const pick = (value: string): void => {
    if (!busy && value !== shown) onPick(value)
  }
  const labelOf = (choice: Choice) => (
    <span className="assets-setting-choice-label">
      {choice.label}
      {pending && choice.value === shown ? <LoadingIndicator size="sm" /> : null}
    </span>
  )
  const current = choices.find(choice => choice.value === shown)
  const label = `${title}：挑一档`
  return (
    <div className="assets-setting-choices" aria-busy={pending}>
      {choices.length <= SEGMENTS_MOST ? (
        <Segmented
          label={label}
          value={shown ?? ''}
          onValueChange={pick}
          options={choices.map(choice => ({
            value: choice.value,
            label: labelOf(choice),
            ...(choice.description === undefined ? {} : { hint: choice.description }),
          }))}
        />
      ) : (
        <Select value={shown ?? ''} onValueChange={pick}>
          <SelectTrigger size="sm" aria-label={label}>
            <SelectValue placeholder="挑一档">
              {current === undefined ? null : labelOf(current)}
            </SelectValue>
          </SelectTrigger>
          <SelectContent>
            {choices.map(choice => (
              <SelectItem key={choice.value} value={choice.value}>
                <span className="assets-setting-option">
                  {choice.label}
                  {choice.description === undefined ? null : (
                    <span className="assets-setting-option-text">{choice.description}</span>
                  )}
                </span>
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      )}
    </div>
  )
}

/** The press that writes, with its wait inside it; its receipt is on the line under it. */
function SetButton({
  row,
  disabled,
  onPress,
}: {
  readonly row: Row
  readonly disabled: boolean
  readonly onPress?: () => void
}): JSX.Element {
  const pending = sentKind(row) !== 'clear' && sentKind(row) !== null && waiting(row)
  const present = useContext(SetPresent)
  useEffect(() => {
    present(true)
    return () => present(false)
  }, [present])
  return (
    <Button
      type={onPress === undefined ? 'submit' : 'button'}
      disabled={disabled}
      aria-busy={busyOf(row)}
      onClick={event => {
        if (busyOf(row)) event.preventDefault()
        else onPress?.()
      }}
    >
      {pending ? <LoadingIndicator size="sm" /> : null}
      保存
    </Button>
  )
}

function SwitchPick({ row, driver }: Props): JSX.Element {
  const view = row.view
  const on = shownSwitch(row) ?? false
  const pending = waiting(row) && sentKind(row) === 'set-value'
  return (
    <div className="assets-setting-value">
      <label className="assets-setting-switch">
        <Switch
          checked={on}
          aria-busy={busyOf(row)}
          onCheckedChange={next => {
            if (!busyOf(row) && next !== on)
              driver.setValue(row.key, { kind: 'boolean', value: next })
          }}
          aria-label={`${view.declaration.title}：开或关`}
        />
        <span>{on ? '开' : '关'}</span>
        {pending ? <LoadingIndicator size="sm" /> : null}
      </label>
    </div>
  )
}

function TextValue({ row, driver }: Props): JSX.Element {
  const view = row.view
  const [typed, type] = useDraft<string>(view.revision)
  const shown = effectiveText(view) ?? ''
  const text = typed ?? shown
  return (
    <form
      className="assets-setting-value"
      onSubmit={event => {
        event.preventDefault()
        if (!busyOf(row) && text !== '' && text !== shown)
          driver.setValue(row.key, { kind: 'string', value: text })
      }}
    >
      <Input
        aria-label={`${view.declaration.title}：填一个值`}
        value={text}
        readOnly={busyOf(row)}
        onChange={event => type(event.target.value)}
      />
      <SetButton row={row} disabled={text === '' || text === shown} />
    </form>
  )
}

function NumberValue({ row, driver }: Props): JSX.Element {
  const view = row.view
  const [typed, type] = useDraft<string>(view.revision)
  const set = view.kind === 'ordinary' && view.effective.value.kind === 'set'
  const value = set ? view.effective.value.value : null
  const shown = value?.kind === 'number' ? value.lexeme : ''
  const lexeme = (typed ?? shown).trim()
  const ready = NUMBER.test(lexeme) && lexeme !== shown
  return (
    <form
      className="assets-setting-value"
      onSubmit={event => {
        event.preventDefault()
        if (!busyOf(row) && ready) driver.setValue(row.key, { kind: 'number', lexeme })
      }}
    >
      <Input
        aria-label={`${view.declaration.title}：填一个数`}
        inputMode="decimal"
        value={typed ?? shown}
        readOnly={busyOf(row)}
        onChange={event => type(event.target.value)}
      />
      {view.kind === 'ordinary' && view.unit !== undefined ? (
        <span className="assets-setting-unit">{view.unit}</span>
      ) : null}
      <SetButton row={row} disabled={!ready} />
    </form>
  )
}

function SecretInput({ row, driver }: Props): JSX.Element | null {
  const [typed, setTyped] = useState('')
  const view = row.view
  if (view.kind !== 'secret') return null
  return (
    <>
      {secretWordShown(view) ? <StateWord state={view.own} /> : null}
      <form
        className="assets-setting-secret"
        onSubmit={event => {
          event.preventDefault()
          if (busyOf(row) || typed === '') return
          const secret = typed
          setTyped('')
          driver.setSecret(row.key, secret)
        }}
      >
        <Input
          className="assets-setting-secret-input"
          type="password"
          autoComplete="off"
          aria-label={`${view.declaration.title}：输入秘密`}
          value={typed}
          readOnly={busyOf(row)}
          onChange={event => setTyped(event.target.value)}
        />
        <SetButton row={row} disabled={typed === ''} />
      </form>
    </>
  )
}

function Locked({ view }: { readonly view: SettingView }): JSX.Element | null {
  if (view.editable.kind === 'yes') return null
  if (view.kind === 'ordinary' && view.retired !== undefined) return null
  if (unsettledIn(view) !== undefined) return null
  return (
    <div className="assets-setting-locked">
      <p className="assets-setting-locked-value">{shownValue(view)}</p>
      <p className="assets-setting-lock">
        <LockIcon aria-hidden="true" />
        {LOCK_REASON[view.editable.reason]}
      </p>
    </div>
  )
}

/** The control of a setting: what is put on the kind of its value, or the one the row draws itself. */
function Controls({ row, driver }: Props): ReactNode {
  const drawer = useContext(ControlDrawContext)
  const view = row.view
  const [changed, change] = useDraft<JsonValue>(view.revision)
  const ownNode = <OwnControls row={row} driver={driver} />
  const own = (): ReactNode => ownNode
  if (drawer === null || view.kind !== 'ordinary' || view.editable.kind !== 'yes') return own()
  const kind = valueKindOf(view.valueSchema)
  if (kind === null) return own()
  const ownValue = view.own.kind === 'set' ? view.own.value : undefined
  const flips = kind === 'boolean'
  const subject = {
    title: view.declaration.title,
    schema: view.valueSchema,
    value: flips ? (sentValue(row) ?? ownValue) : (changed ?? ownValue),
    disabled: busyOf(row),
    change: flips
      ? (value: JsonValue) => {
          if (!busyOf(row)) driver.setValue(row.key, value)
        }
      : change,
  }
  return assetsControl.draw(drawer, kind, subject, own, drawn =>
    drawn === ownNode || flips ? (
      drawn
    ) : (
      <>
        {drawn}
        <SetButton
          row={row}
          disabled={changed === undefined}
          onPress={() => {
            if (changed !== undefined) driver.setValue(row.key, changed)
          }}
        />
      </>
    ),
  )
}

function OwnControls({ row, driver }: Props): ReactNode {
  const view = row.view
  if (view.editable.kind !== 'yes') return <Locked view={view} />
  const control = controlFor(view)
  const choices = choicesOf(view, control)
  if (choices !== null)
    return (
      <Choices
        title={view.declaration.title}
        choices={choices}
        row={row}
        onPick={value =>
          view.kind === 'permission'
            ? driver.set(row.key, value)
            : driver.setValue(row.key, { kind: 'string', value })
        }
      />
    )
  if (view.kind === 'secret') return <SecretInput row={row} driver={driver} />
  if (control.kind === 'text') return <TextValue row={row} driver={driver} />
  if (control.kind === 'switch') return <SwitchPick row={row} driver={driver} />
  if (control.kind === 'number') return <NumberValue row={row} driver={driver} />
  const type =
    view.kind === 'ordinary' && view.valueSchema.kind === 'object'
      ? view.valueSchema.entries.find(entry => entry.key === 'type')?.value
      : undefined
  const kind = type?.kind === 'string' ? type.value : null
  if (kind === 'object' || kind === 'array')
    return <JsonValueInput row={row} driver={driver} kind={kind} />
  return <p className="assets-setting-locked-value">{shownValue(view)}</p>
}

function JsonValueInput({
  row,
  driver,
  kind,
}: Props & Readonly<{ kind: 'object' | 'array' }>): JSX.Element {
  const view = row.view
  const [typed, type] = useDraft<string>(view.revision)
  const value =
    view.kind === 'ordinary' && view.effective.value.kind === 'set'
      ? view.effective.value.value
      : undefined
  const shown = value === undefined ? '' : writeJsonText(value)
  const text = typed ?? shown
  const read = bodyOfText(text)
  const valid = read.kind === 'body' && read.body.kind === kind
  const changed = text !== shown
  return (
    <>
      <form
        className="assets-setting-value"
        onSubmit={event => {
          event.preventDefault()
          if (!busyOf(row) && changed && valid && read.kind === 'body')
            driver.setValue(row.key, read.body)
        }}
      >
        <Textarea
          aria-label={`${view.declaration.title}：JSON`}
          value={text}
          readOnly={busyOf(row)}
          aria-invalid={typed !== undefined && !valid}
          onChange={event => type(event.target.value)}
        />
        <SetButton row={row} disabled={!changed || !valid} />
      </form>
      {typed !== undefined && !valid && (
        <p className="assets-setting-purpose" role="status">
          {read.kind === 'invalid'
            ? read.reason
            : kind === 'object'
              ? '需要一个 JSON 对象。'
              : '需要一个 JSON 数组。'}
        </p>
      )}
    </>
  )
}

function WriteLine({ row, driver }: Props): JSX.Element | null {
  const write = row.write
  switch (write.kind) {
    case 'none':
    case 'submitting':
    case 'succeeded':
      return null
    case 'refused':
    case 'unconfirmed':
      return <NoticeLine notice={write.notice} />
    case 'unknown':
      return (
        <NoticeLine
          notice={write.notice}
          action={
            write.confirming
              ? undefined
              : { label: '再确认一次', onClick: () => driver.confirm(row.key) }
          }
        />
      )
  }
}

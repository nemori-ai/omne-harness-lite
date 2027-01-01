import type { ImServiceView } from '@omne-harness/im-protocol'
import {
  AddIcon,
  Button,
  DeleteIcon,
  Field,
  IconButton,
  InlineNotice,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  fieldHintId,
} from '@omne-harness/ui-kit'
import { useId, useState, type JSX } from 'react'
import {
  lookOf,
  LOOKS,
  missingIn,
  standingOf,
  startOf,
  waysOf,
  type ActionField,
  type Drafted,
  type LookWritten,
  type Placed,
} from '../model/looks.ts'
import {
  GIVES_UNSAID,
  LOOK_TERMS,
  lookText,
  missingText,
  standingText,
  WAYS,
} from '../model/words.ts'
import { imLookForm } from '../parts.ts'

const keyOf = (tool: string, action: string): string => `${tool}/${action}`

function FieldPick({
  field,
  placed,
  onPlace,
}: Readonly<{
  field: ActionField
  placed: Placed
  onPlace: (placed: Placed) => void
}>): JSX.Element {
  const id = useId()
  return (
    <Field id={id} label={field.field} {...(field.says === '' ? {} : { hint: field.says })}>
      <div className="im-look-field">
        <Select
          value={placed.how}
          onValueChange={how => onPlace({ ...placed, how: how as Placed['how'] })}
        >
          <SelectTrigger aria-label={`${field.field} 怎么给`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {waysOf(field).map(how => (
              <SelectItem key={how} value={how}>
                {WAYS[how]}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {placed.how === 'fixed' ? (
          <Input
            id={id}
            value={placed.text}
            aria-describedby={field.says === '' ? undefined : fieldHintId(id)}
            placeholder={field.type === 'flag' ? 'true 或 false' : '同事改不了这里'}
            onChange={event => onPlace({ ...placed, text: event.target.value })}
          />
        ) : null}
      </div>
    </Field>
  )
}

/** Picks one action of one service, and says of each of its places who fills it in. What it gives back stands above the button that opens it. */
function LookDraft({
  services,
  names,
  onAdd,
  onDrop,
}: Readonly<{
  services: readonly ImServiceView[]
  names: readonly string[]
  onAdd: (look: LookWritten) => void
  onDrop: () => void
}>): JSX.Element {
  const id = useId()
  const [draft, setDraft] = useState<Drafted | null>(null)
  const [isTried, setTried] = useState(false)
  const all = services.flatMap(({ tool, name, actions }) =>
    actions.map(action => ({ tool, name, action })),
  )
  const missing = draft === null ? null : missingIn(draft, names)
  return (
    <div className="im-look-form" role="group" aria-label="开一样" {...imLookForm.props}>
      <p className="im-meta">{LOOK_TERMS}</p>
      <Field id={`${id}-action`} label="哪个动作">
        <Select
          value={draft === null ? '' : keyOf(draft.tool, draft.action.action)}
          onValueChange={key => {
            const one = all.find(({ tool, action }) => keyOf(tool, action.action) === key)
            if (one === undefined) return
            const { tool, action } = one
            setTried(false)
            setDraft({ tool, action, name: draft?.name ?? '', picks: startOf(action) })
          }}
        >
          <SelectTrigger id={`${id}-action`} aria-label="哪个动作">
            <SelectValue placeholder="从你接好的服务里挑" />
          </SelectTrigger>
          <SelectContent>
            {all.map(({ tool, name, action }) => (
              <SelectItem key={keyOf(tool, action.action)} value={keyOf(tool, action.action)}>
                {`${name}：${action.action}`}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
      {draft === null ? null : (
        <>
          {draft.action.says === '' ? null : <p className="im-words">{draft.action.says}</p>}
          {draft.action.gives === null ? (
            <InlineNotice tone="caution">{GIVES_UNSAID}</InlineNotice>
          ) : (
            <div role="group" aria-label="它会交回什么">
              <p>它会交回：</p>
              <ul className="im-gives">
                {draft.action.gives.map(({ field, says }) => (
                  <li key={field}>{says === '' ? field : `${field}：${says}`}</li>
                ))}
              </ul>
            </div>
          )}
          <Field id={`${id}-name`} label="叫它什么" hint="助理按这个名字去查，同事看不见。">
            <Input
              id={`${id}-name`}
              value={draft.name}
              placeholder="看忙闲"
              aria-describedby={fieldHintId(`${id}-name`)}
              onChange={event => setDraft({ ...draft, name: event.target.value })}
            />
          </Field>
          {draft.action.takes.map(field => (
            <FieldPick
              key={field.field}
              field={field}
              placed={draft.picks[field.field]!}
              onPlace={placed =>
                setDraft({ ...draft, picks: { ...draft.picks, [field.field]: placed } })
              }
            />
          ))}
          {isTried && missing !== null ? (
            <InlineNotice tone="caution">{missingText(missing)}</InlineNotice>
          ) : null}
        </>
      )}
      <div className="im-brief-ends">
        <Button
          variant="outline"
          disabled={draft === null}
          onClick={() => {
            if (draft === null) return
            if (missing !== null) return setTried(true)
            onAdd(lookOf(draft))
          }}
        >
          加上这一样
        </Button>
        <Button variant="ghost" onClick={onDrop}>
          不加了
        </Button>
      </div>
    </div>
  )
}

export type Services = Readonly<{
  /** Null: they cannot be read now. */
  list: readonly ImServiceView[] | null
  look: () => void
}>

/** What is opened in one note, as it will be saved with it. */
export function LooksField({
  looks,
  services,
  onChange,
}: Readonly<{
  looks: readonly LookWritten[]
  services: Services
  onChange: (looks: readonly LookWritten[]) => void
}>): JSX.Element {
  const [isAdding, setAdding] = useState(false)
  const ready = services.list?.filter(({ actions }) => actions.length > 0) ?? []
  return (
    <div className="im-looks" role="group" aria-label="单独开给他们查的">
      <p>单独开给他们查的</p>
      {looks.length === 0 ? (
        <p className="im-meta">没开。同事问「他周三有空吗」这类，助理只能来问你。</p>
      ) : (
        <ul>
          {looks.map(look => {
            const stands = standingText(standingOf(look, services.list))
            return (
              <li key={look.name} className="im-exchange-line">
                <span className="im-exchange-name">{look.name}</span>
                <span className="im-meta">{stands ?? lookText(look)}</span>
                <IconButton
                  label={`撤掉「${look.name}」`}
                  size="icon-compact"
                  onClick={() => onChange(looks.filter(each => each !== look))}
                >
                  <DeleteIcon aria-hidden="true" />
                </IconButton>
              </li>
            )
          })}
        </ul>
      )}
      {isAdding && ready.length > 0 ? (
        <LookDraft
          services={ready}
          names={looks.map(({ name }) => name)}
          onDrop={() => setAdding(false)}
          onAdd={look => {
            onChange([...looks, look])
            setAdding(false)
          }}
        />
      ) : (
        <>
          {isAdding ? (
            <p role="status" className="im-meta">
              {services.list === null
                ? '现在读不到你接好的服务，过一会儿再试。'
                : '你接好的服务里，还没有能开的。先去资产页接一个 MCP 服务，例如日历。'}
            </p>
          ) : null}
          <div>
            <Button
              variant="outline"
              disabled={looks.length >= LOOKS}
              onClick={() => {
                services.look()
                setAdding(true)
              }}
            >
              <AddIcon aria-hidden="true" />
              开一样给他们查
            </Button>
          </div>
        </>
      )}
    </div>
  )
}

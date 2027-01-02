import { REASONING_EFFORTS } from '@omne-harness/session-protocol'
import {
  DropdownMenuItem,
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@omne-harness/ui-kit'
import {
  Fragment,
  memo,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react'
import { useOffered } from './use-offered.ts'
import type { HistoryEntry } from '../model/content.ts'
import {
  EFFORT_WORD,
  type ModelChoice,
  type ModelSelectionStore,
  type ReasoningEffort,
} from '../model/model-selection.ts'
import {
  FOLD_RANK,
  FoldedChoice,
  type FoldedOption,
  groupsOf,
  HeadingChoice,
  useHeadingFolded,
  useHeadingOpening,
  useHeadingRead,
  useSaidOnce,
} from './heading-fold.tsx'
import { OpenHistoryContext } from './open-history.ts'
import { useModelChoiceAsked } from '../model/model-choice-ask.ts'
import { sessionHeaderModel } from '../parts.ts'
import { outcomeSentence } from '../model/notices.ts'

const DEFAULT = 'default'
const defaultLabel = (choice: ModelChoice | undefined) =>
  `模型默认（${choice?.defaultReasoningEffort === undefined ? '供应商默认' : EFFORT_WORD[choice.defaultReasoningEffort]}）`
const effortFace = (effort: ReasoningEffort | undefined) =>
  `推理 · ${effort === undefined ? '默认' : EFFORT_WORD[effort]}`

/** A route is the provider, then the model's own name: the name is what a person reads, the provider its group. */
const nameOf = (route: string): string => route.slice(route.lastIndexOf('/') + 1)
const providerOf = (route: string): string | undefined =>
  route.includes('/') ? route.slice(0, route.indexOf('/')) : undefined

/** `brief` is the face in the bar when it differs from the value the `⋯` writes after the name. */
type ChoiceProps = Parameters<typeof FoldedChoice>[0] & Readonly<{ brief?: string }>

type Opening = Readonly<{ open?: boolean; onOpenChange?: (open: boolean) => void }>

function InlineChoice({
  label,
  value,
  shown,
  brief = shown,
  options,
  onPick,
  onOpen,
  open,
  onOpenChange,
}: ChoiceProps & Opening) {
  if (options === null)
    return (
      <span>
        {label}：{shown}
      </span>
    )
  return (
    <Select
      value={value}
      onValueChange={onPick}
      {...(open === undefined ? {} : { open })}
      onOpenChange={next => {
        onOpenChange?.(next)
        if (next) onOpen?.()
      }}
    >
      <SelectTrigger aria-label={label} size="sm">
        <SelectValue>{brief}</SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" align="end">
        {groupsOf(options).map(group => (
          <Fragment key={group.name ?? ''}>
            {group.name === undefined ? (
              group.options.map(optionItem)
            ) : (
              <SelectGroup>
                <SelectLabel>{group.name}</SelectLabel>
                {group.options.map(optionItem)}
              </SelectGroup>
            )}
          </Fragment>
        ))}
      </SelectContent>
    </Select>
  )
}

function optionItem(option: FoldedOption) {
  return (
    <SelectItem key={option.value} value={option.value} disabled={option.disabled ?? false}>
      {option.label}
      {option.note == null ? null : (
        <span className="omne-session-model-note">（{option.note}）</span>
      )}
    </SelectItem>
  )
}

// Two routes that show the same name are told apart by the provider that serves each.
function routeOption(
  choice: ModelChoice,
  previous: ReasoningEffort | undefined,
  shared: ReadonlySet<string>,
) {
  const effort =
    previous !== undefined && choice.reasoningEfforts?.includes(previous) ? previous : undefined
  const usesDefault = choice.selectable && previous !== effort
  const served =
    shared.has(nameOf(choice.route)) && choice.provider !== undefined
      ? `经 ${choice.provider}`
      : null
  const note = [
    served,
    choice.note,
    usesDefault
      ? `未提供${previous === undefined ? '' : EFFORT_WORD[previous]}档，切换并使用模型默认强度`
      : null,
  ]
    .filter(Boolean)
    .join('；')
  return {
    value: choice.route,
    label: nameOf(choice.route),
    group: providerOf(choice.route) ?? choice.provider,
    disabled: !choice.selectable,
    note: note === '' ? null : note,
    effort,
  }
}

function sharedNames(choices: readonly ModelChoice[]): ReadonlySet<string> {
  const seen = new Set<string>()
  const shared = new Set<string>()
  for (const { route } of choices) {
    const name = nameOf(route)
    if (seen.has(name)) shared.add(name)
    seen.add(name)
  }
  return shared
}

// A model that cannot be picked is offered while it is the current one, or while this session's
// content is what stops it, to say why.
function routesOf(
  choices: readonly ModelChoice[],
  model: string,
  previous: ReasoningEffort | undefined,
) {
  const offered = choices.filter(
    choice => choice.selectable || choice.route === model || (choice.blocks ?? 0) > 0,
  )
  const shared = sharedNames(offered)
  const routes = offered.map(choice => routeOption(choice, previous, shared))
  if (!choices.some(choice => choice.route === model))
    routes.unshift({
      value: model,
      label: nameOf(model),
      group: providerOf(model),
      disabled: true,
      note: '不在现在的列表里',
      effort: undefined,
    })
  return routes
}

type Props = Readonly<{ store: ModelSelectionStore; tenant: string; session: string }>

function useAskedOpen({ store, tenant, session }: Props, inBar: boolean) {
  const folded = useHeadingFolded(FOLD_RANK.model)
  const state = useState(false)
  const [, setOpen] = state
  const asked = useCallback(() => {
    if (!inBar) return
    void store.loadChoices({ tenant, session })
    if (!folded) setOpen(true)
  }, [store, tenant, session, inBar, folded, setOpen])
  useModelChoiceAsked(session, asked)
  return state
}

export function ModelAction(props: Props) {
  const inBar = useHeadingRead(props.store, 'model', props.tenant, props.session)
  const { entries } = useContext(OpenHistoryContext)
  const history = useRef(entries)
  useLayoutEffect(() => {
    history.current = entries
  })
  return <ModelChoices {...props} inBar={inBar} history={history} />
}

const ModelChoices = memo(function ModelChoices({
  store,
  tenant,
  session,
  inBar,
  history,
}: Props & Readonly<{ inBar: boolean; history: RefObject<readonly HistoryEntry[]> }>): ReactNode {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(tenant, session, listener),
    [store, tenant, session],
  )
  const view = useSyncExternalStore(subscribe, () => store.read(tenant, session))
  const where = useMemo(() => ({ tenant, session }), [tenant, session])
  const listing = useOffered(store, where, inBar)
  const [said, say] = useState<string | null>(null)
  useSaidOnce(said, say)
  const [open, setOpen] = useAskedOpen({ store, tenant, session }, inBar)
  const opening = useHeadingOpening(FOLD_RANK.model)
  useEffect(() => {
    if (inBar) say(null)
  }, [store, tenant, session, inBar])
  if (view.kind === 'unread') return null
  if (view.kind === 'unreadable') {
    const reason = `模型读不到：${outcomeSentence(view.reason)}`
    return (
      <HeadingChoice
        rank={FOLD_RANK.model}
        bar={
          <span className="omne-session-model" {...sessionHeaderModel.props} role="status">
            {reason}
          </span>
        }
        menu={() => <DropdownMenuItem disabled>{reason}</DropdownMenuItem>}
      />
    )
  }
  const choices = listing.kind === 'listed' ? listing.choices : null
  const current = choices?.find(choice => choice.route === view.model)
  const routes = choices === null ? null : routesOf(choices, view.model, view.reasoningEffort)
  const modelChoice = (tell: (text: string) => void): ChoiceProps => ({
    label: '模型',
    value: view.model,
    shown: nameOf(view.model),
    options: routes,
    // What the session holds changes as it goes: the list is read again whenever it is opened.
    onOpen: () => void store.loadChoices(where),
    onPick(model) {
      const selected = routes?.find(option => option.value === model)
      if (selected !== undefined && !selected.disabled)
        void store.select(tenant, session, model, selected.effort, history.current).then(text => {
          if (text !== null) tell(text)
        })
    },
  })
  const effortChoice = (tell: (text: string) => void): ChoiceProps => ({
    label: '推理强度',
    value: view.reasoningEffort ?? DEFAULT,
    shown: view.reasoningEffort === undefined ? '默认' : EFFORT_WORD[view.reasoningEffort],
    brief: effortFace(view.reasoningEffort),
    options:
      choices === null
        ? null
        : [
            { value: DEFAULT, label: defaultLabel(current), disabled: !current?.selectable },
            ...REASONING_EFFORTS.map(value => {
              const supported = current?.reasoningEfforts?.includes(value)
              return {
                value,
                label: EFFORT_WORD[value],
                disabled: !current?.selectable || !supported,
                note: supported ? null : '此型号未提供',
              }
            }),
          ],
    onPick(picked) {
      const effort = REASONING_EFFORTS.find(value => value === picked)
      if (picked !== DEFAULT && effort === undefined) return
      void store.select(tenant, session, view.model, effort).then(text => {
        if (text !== null) tell(text)
      })
    },
  })
  return (
    <HeadingChoice
      rank={FOLD_RANK.model}
      bar={
        <span className="omne-session-model" {...sessionHeaderModel.props}>
          <InlineChoice {...modelChoice(say)} open={open} onOpenChange={setOpen} />
          <InlineChoice {...effortChoice(say)} />
          {said === null ? null : (
            <span className="omne-session-receipt" role="status">
              {said}
            </span>
          )}
        </span>
      }
      menu={tell => (
        <>
          <FoldedChoice {...modelChoice(tell)} opened={opening} />
          <FoldedChoice {...effortChoice(tell)} />
        </>
      )}
    />
  )
})

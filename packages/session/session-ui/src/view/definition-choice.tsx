import {
  AssistantIcon,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  IconButton,
} from '@omne-harness/ui-kit'
import { useCallback, useState, useSyncExternalStore, type ReactNode } from 'react'
import type { DefinitionChoiceStore } from '../model/definition-choice.ts'
import { useOffered } from './use-offered.ts'

const USUAL = ''

/** The definition a creation that names none takes, once the server said it; null until then. */
export function useUsualDefinition(store: DefinitionChoiceStore, tenant: string): string | null {
  const subscribe = useCallback(
    (listener: () => void) => store.subscribeUsual(tenant, listener),
    [store, tenant],
  )
  return useSyncExternalStore(subscribe, () => store.usualOf(tenant))
}

// A definition the tenant cannot use: the row is not to be picked, says why under the name, and 用不了 at its end.
function Named({ name, why }: { readonly name: string; readonly why: string | undefined }) {
  if (why === undefined) return <span>{name}</span>
  return (
    <span className="omne-sessions-new-agent-named">
      <span>{name}</span>
      <span className="omne-sessions-new-agent-why">{why}</span>
    </span>
  )
}

/** The Agent definition the next new session is of: the deployment's own, marked 默认, until another on offer is picked.
 * The pick is said on the row of 新建会话 and kept for the tenant; one no longer on offer falls back. */
export function useNewSessionDefinition(
  store: DefinitionChoiceStore,
  tenant: string,
): Readonly<{ definition: string | undefined; picker: ReactNode; name: string | null }> {
  const listing = useOffered(store, tenant)
  const usual = useUsualDefinition(store, tenant)
  const [picks, setPicks] = useState<Readonly<Record<string, string>>>({})
  if (listing.kind !== 'listed' || listing.choices.length === 0)
    return { definition: undefined, picker: null, name: null }
  const kept = picks[tenant] ?? store.picks?.read(tenant) ?? USUAL
  const usable = listing.choices.filter(choice => choice.unusable === undefined)
  const marked = usable.some(choice => choice.name === usual)
  const offered = usable.find(choice => choice.name === kept && choice.name !== usual)
  const pick = (name: string) => {
    const next = name === usual ? USUAL : name
    setPicks(before => ({ ...before, [tenant]: next }))
    store.picks?.write(tenant, next)
  }
  const picker = (
    <DropdownMenu
      onOpenChange={open => {
        // What a tenant holds changes outside this page: each opening reads the list again.
        if (open) void store.loadChoices(tenant)
      }}
    >
      <DropdownMenuTrigger asChild>
        <IconButton label="新会话的 Agent" className="omne-sessions-new-agent-choice">
          <AssistantIcon aria-hidden="true" />
        </IconButton>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuLabel>新会话的 Agent</DropdownMenuLabel>
        <DropdownMenuRadioGroup
          value={offered?.name ?? (marked && usual !== null ? usual : USUAL)}
          onValueChange={pick}
        >
          {marked ? null : <DropdownMenuRadioItem value={USUAL}>默认</DropdownMenuRadioItem>}
          {listing.choices.map(choice => (
            <DropdownMenuRadioItem
              key={choice.name}
              value={choice.name}
              textValue={choice.name}
              title={choice.summary}
              disabled={choice.unusable !== undefined}
            >
              <Named name={choice.name} why={choice.unusable} />
              {choice.name === usual ? (
                <span className="omne-sessions-new-agent-usual">默认</span>
              ) : null}
              {choice.unusable === undefined ? null : (
                <span className="omne-sessions-new-agent-usual">用不了</span>
              )}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
  return { definition: offered?.name, picker, name: offered?.name ?? null }
}

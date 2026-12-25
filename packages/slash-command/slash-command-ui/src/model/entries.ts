import type { ActionItem } from '@omne-harness/shell-contract'
import type { SlashCommandCatalog, SlashCommandEntry } from '@omne-harness/slash-command-protocol'
import type { Answer } from './ports.ts'

/** What the module may do to the composer on show; each answers why not when none is open. */
export type ComposerWriter = Readonly<{
  write(text: string): true | string
  say(text: string): true | string
}>

const GROUPS: Readonly<Record<SlashCommandEntry['kind'], string>> = {
  system: '系统命令',
  prompt: '提示词命令',
  reference: 'Skill',
}

/** A system command that takes nothing runs as it is; every other entry is written into the composer to go on.
 *  A Skill is named by its name: its description is written for the agent, not for the palette. */
export function entryActions(
  catalog: SlashCommandCatalog,
  writer: () => ComposerWriter | undefined,
): readonly ActionItem[] {
  return catalog.entries.map((entry, order) => {
    const slash = `/${entry.name}`
    const runs = entry.kind === 'system' && entry.hint === undefined
    return {
      id: `slash-command.${entry.full}`,
      title: entry.kind === 'reference' ? entry.name : entry.title,
      group: GROUPS[entry.kind],
      kind: 'command',
      order: 100 + order,
      slash,
      available: () => entry.unavailable ?? (writer() === undefined ? '没有打开的输入框' : true),
      run: () => {
        const done = runs ? writer()?.say(slash) : writer()?.write(`${slash} `)
        if (done !== true) throw new Error(done ?? '没有打开的输入框')
      },
    } satisfies ActionItem
  })
}

const TYPED = /^\/([\w-]+)(?:[ \t]+(.*))?$/u

/** A control or an interface action typed whole, with the words after it when it takes any; one on the composer's words does not run where it is typed. */
export function typedAction(
  text: string,
  actions: readonly ActionItem[],
): Readonly<{ action: ActionItem; words: string }> | undefined {
  const typed = TYPED.exec(text.trim())
  const name = typed?.[1]
  const words = typed?.[2] ?? ''
  if (name === undefined) return undefined
  const action = actions.find(
    each =>
      each.kind !== 'command' &&
      (each.slash === undefined
        ? words === '' && each.id.slice(each.id.lastIndexOf('.') + 1) === name
        : each.slash === `/${name}`) &&
      !(each.keys ?? []).some(key => key.layer === 'composer'),
  )
  return action === undefined ? undefined : { action, words }
}

export const CLEARED: Answer = { kind: 'edit', text: '', caret: 0 }

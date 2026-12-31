import type { Context, Plugin } from '@deepseek-ai/cordis'
import type { Adoption, Registry } from '@omne-harness/dynamis'
import type { ShellService } from './cordis.ts'
import {
  pointReader,
  protocolClientOf,
  referenceOf,
  referencesOf,
  type BoundOf,
  type Need,
} from './needs.ts'
import type { ServiceKey } from './service-key.ts'
import type { SlotName } from './slots.ts'

export type Provide = <T>(key: ServiceKey<T>, value: NoInfer<T>) => void

export type UiModuleDefinition<N extends Readonly<Record<string, Need>>> = Readonly<{
  name: string
  needs: N
  apply: (shell: ShellService, bound: BoundOf<N>, provide: Provide) => void | (() => void)
}>

type NeedsModule = UiModuleDefinition<Record<string, Need>>

function lacking(shell: ShellService): ShellService {
  return new Proxy(shell, {
    get(target, key) {
      if (key === 'contribute')
        return (slot: SlotName, item: never) => {
          if (slot === 'pages' || slot === 'gate') target.contribute(slot, item)
        }
      if (key === 'contributeAll')
        return (slot: Exclude<SlotName, 'pages'>, items: readonly never[]) =>
          slot === 'gate' ? target.contributeAll(slot, items) : () => undefined
      if (key === 'putChoice') return () => () => undefined
      const value: unknown = Reflect.get(target, key)
      return typeof value === 'function' ? value.bind(target) : value
    },
  })
}

function started<T>(shell: ShellService, module: string, apply: () => T): T {
  try {
    const back = apply()
    shell.markStart(module, 'started')
    return back
  } catch (error) {
    shell.markStart(module, 'threw')
    throw error
  }
}

function turnOf(definition: NeedsModule, bound: object, whole: boolean): Plugin.Object {
  return {
    name: definition.name,
    inject: ['shell'],
    apply(ctx: Context) {
      const provide: Provide = (key, value) => {
        if (whole) ctx.shell.offer(key, value)
      }
      const shell = whole ? ctx.shell : lacking(ctx.shell)
      const back = started(ctx.shell, definition.name, () =>
        definition.apply(shell, bound as BoundOf<Record<string, Need>>, provide),
      )
      if (back !== undefined) ctx.effect(() => back, 'ui-module.apply')
    },
  }
}

function followAdoption(ctx: Context, definition: NeedsModule, bound: object): void {
  const { shell } = ctx
  let mark: string | undefined
  let turn: { dispose(): Promise<void> } | undefined
  let turning: Promise<void> = Promise.resolve()
  let gone = false
  const followed = Object.entries(definition.needs)
    .filter(([, need]) => need.kind === 'point' && need.optional)
    .map(([slot]) => slot)
  const markOf = (adoption: Adoption | undefined): string =>
    JSON.stringify(adoption, (key, value: unknown) => (followed.includes(key) ? undefined : value))
  const settle = (): void => {
    const adoption = shell.adoption(definition.name)
    const next = markOf(adoption)
    if (next === mark) return
    mark = next
    const last = turn
    turn = undefined
    turning = turning
      .then(() => last?.dispose())
      .then(() => {
        if (gone || mark !== next) return
        turn = ctx.plugin(turnOf(definition, bound, adoption?.kind === 'adopted'))
      })
  }
  ctx.effect(() => {
    const stop = shell.watchAdoptions(settle)
    return () => {
      gone = true
      stop()
      shell.markStart(definition.name, 'gone')
    }
  }, 'ui-module.adoption')
  settle()
}

function boundOf(shell: ShellService, registry: () => Registry, needs: Record<string, Need>) {
  const bound: Record<string, unknown> = {}
  for (const [slot, need] of Object.entries(needs)) {
    const reference = referenceOf(need)
    bound[slot] =
      need.kind === 'protocol'
        ? protocolClientOf(registry, need)
        : pointReader(registry, reference, listener => shell.watchAdoptions(listener))
  }
  return Object.freeze(bound)
}

export function defineUiModule<N extends Readonly<Record<string, Need>>>(
  definition: UiModuleDefinition<N>,
): Plugin.Object {
  const module = definition as unknown as NeedsModule
  return {
    name: module.name,
    inject: ['shell'],
    apply(ctx: Context) {
      const { shell } = ctx
      shell.require(module.name, referencesOf(module.needs))
      followAdoption(
        ctx,
        module,
        boundOf(shell, () => shell.registry(), module.needs),
      )
    },
  }
}

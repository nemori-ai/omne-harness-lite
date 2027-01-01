import type { Context } from '@deepseek-ai/cordis'
import { toolBindingsKey } from '@omne-harness/tool-cordis-contract/cordis'
import type { ArgumentsCheck } from '@omne-harness/tool-host-local'
import type { LocalToolBindingsService } from '@omne-harness/tool-host-local/cordis'

type Bindings = LocalToolBindingsService<unknown, unknown, never>

/** The lookup is lazy: who asks may be installed before the bindings are. */
export const argumentsCheckOf =
  (ctx: Context): ArgumentsCheck<unknown> =>
  (access, request) =>
    (ctx.get(toolBindingsKey, false) as Bindings | undefined)?.programArguments(access, request) ??
    Promise.resolve({ kind: 'unavailable' })

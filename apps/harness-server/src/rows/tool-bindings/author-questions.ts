import { Service, type Context } from '@deepseek-ai/cordis'
import type { AuthorQuestions } from '@omne-harness/assets-access'
import type { StagedPackage } from '@omne-harness/assets'
import { assetManagementKey } from '@omne-harness/assets-cordis-contract'
import {
  askExtensions,
  heldPackage,
  type ExtensionsCallSource,
  type ExtensionsReading,
} from '@omne-harness/assets-tools'
import type { JsonValue } from '@omne-harness/json-text'
import { tenantCodec } from '@omne-harness/legal-identity'
import type { Outcome } from '@omne-harness/operation-result'
import type { PointQuestions } from '@omne-harness/plugin-access'
import { askExtensionPoints } from '@omne-harness/plugin-tools'
import { callFailureText, type CallFailure } from '@omne-harness/tool-contract/provider'
import { extensionSightFor } from './extension-points.ts'
import { extensionsSourceFor } from './extensions.ts'

type Asker = Readonly<{ principal: unknown; tenant: string }>
type Told = Readonly<{ kind: 'said' | 'refused'; text: string }> | Readonly<{ kind: 'unavailable' }>

const UNAVAILABLE = Object.freeze({ kind: 'unavailable' as const })

/** A fault says that nothing could be read, which the entry has its own answer for; every other failure is told in its words. */
function toldOf(subject: string, answer: Outcome<string, CallFailure>): Told {
  if ('ok' in answer) return { kind: 'said', text: answer.ok }
  return answer.failure.kind === 'fault'
    ? UNAVAILABLE
    : { kind: 'refused', text: callFailureText(subject, answer.failure) }
}

/**
 * The questions about extending this system, asked for a tenant with no tool call: each is answered by the function the
 * tool of the agents runs, so an author outside reads the words an agent inside reads.
 * @owner apps/harness-server/src/rows/tool-bindings
 */
export class AuthorQuestionsService extends Service {
  static readonly provide = 'authorQuestions'
  readonly points: PointQuestions
  readonly extensions: AuthorQuestions

  constructor(ctx: Context) {
    super(ctx, AuthorQuestionsService.provide)
    this.points = {
      async ask({ tenant }, { command, params }) {
        const said = await askExtensionPoints(extensionSightFor(ctx, tenant), command, params)
        return toldOf(`OmneExtensionPoints ${command}`, said)
      },
    }
    this.extensions = {
      ask: (asker, asked) => askExtensionsFor(ctx, asker, asked),
      async package(asker, asked) {
        const source = sourceFor(ctx, asker)
        if (source === undefined) return UNAVAILABLE
        const held = await heldPackage(source, asked)
        return 'kind' in held ? held : toldOf('OmneExtensions export', held)
      },
    }
  }
}
export const authorQuestionsKey = AuthorQuestionsService.provide

declare module '@deepseek-ai/cordis' {
  interface Context {
    authorQuestions: AuthorQuestionsService
  }
}

function sourceFor(ctx: Context, { principal, tenant }: Asker): ExtensionsCallSource | undefined {
  const parsed = tenantCodec.parse(tenant)
  return parsed.ok ? extensionsSourceFor(ctx, { principal, tenant: parsed.value }) : undefined
}

function notArrived(staged: Exclude<StagedPackage, { kind: 'ready' }>): Told {
  switch (staged.kind) {
    case 'absent':
      return { kind: 'refused', text: 'There is no such upload: send the files again.' }
    case 'incomplete':
      return {
        kind: 'refused',
        text: `The upload is not whole yet. Still missing: ${staged.missing.join(', ')}.`,
      }
    default:
      return UNAVAILABLE
  }
}

async function askExtensionsFor(
  ctx: Context,
  asker: Asker,
  asked: Readonly<{ command: ExtensionsReading; params: JsonValue; upload?: string | undefined }>,
): Promise<Told> {
  const source = sourceFor(ctx, asker)
  if (source === undefined) return UNAVAILABLE
  const { command, params, upload } = asked
  const answer = async (from: ExtensionsCallSource): Promise<Told> =>
    toldOf(`OmneExtensions ${command}`, await askExtensions(from, command, params))
  if (upload === undefined) return answer(source)
  const staged = await ctx.get(assetManagementKey)?.management.staged({ ...asker, upload })
  if (staged === undefined) return UNAVAILABLE
  if (staged.kind !== 'ready') return notArrived(staged)
  return answer({ ...source, directory: async () => staged.from })
}

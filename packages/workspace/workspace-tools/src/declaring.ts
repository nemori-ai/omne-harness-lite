import { fail, succeed, type Outcome } from '@omne-harness/operation-result'
import { given, type CallFailure } from '@omne-harness/tool-contract/provider'
import type {
  BoundConventions,
  ConventionStands,
  ConventionStop,
  SetAsked,
  StockedPlugin,
} from './conventions-port.ts'
import type { ConventionArguments } from './workspace-protocol.ts'

export type Answer = Outcome<string, CallFailure>

const invalid = (at: string, got: string, takes: string): CallFailure => ({
  kind: 'invalid',
  problems: [{ at, got: given(got), takes }],
})

function stopped(asked: Partial<SetAsked>, stop: ConventionStop): CallFailure {
  const { directory = '', convention = '' } = asked
  switch (stop.kind) {
    case 'outside': {
      const roots = stop.roots.length === 0 ? 'and none is' : `which are ${stop.roots.join(', ')}`
      return invalid(
        'directory',
        directory,
        `one in a workspace attached to this session, ${roots}`,
      )
    }
    case 'not-a-name':
      return invalid('convention', convention, 'the name of a convention, such as obsidian-vault')
    case 'not-a-directory':
      return invalid('directory', directory, 'a directory that is there, and no link')
    case 'busy':
      return { kind: 'busy', why: `another wrote ${stop.file} at the same moment`, again: 'now' }
    case 'unknown':
      return { kind: 'unknown', what: 'the line was written', look: stop.file }
    case 'unreadable':
      return {
        kind: 'needs',
        why: `${stop.file} cannot be read: ${stop.reason}`,
        first: 'correct that file',
      }
    case 'closed':
      return {
        kind: 'closed',
        why: stop.why,
        instead: stop.besides
          ? 'send it with into local, which counts on this machine alone'
          : 'tell the person',
      }
    case 'unavailable':
      return { kind: 'fault', what: stop.diagnostic, effect: 'none' }
  }
}

function whatIsMissing(convention: string, stocked: StockedPlugin | null): string {
  const nothing = `No plugin that interprets ${convention} is installed`
  if (stocked === null)
    return `${nothing}, and none came with this deployment. Until one is, the directory opens as code does.`
  const { plugin, version, standing } = stocked
  switch (standing) {
    case 'absent':
      return `${nothing}. ${plugin} ${version} came with this deployment and does: with OmneExtensions among your tools, install it by the name ${plugin} with OmneExtensions install; without it, ask the person to install it.`
    case 'disabled':
      return `The plugin ${plugin} interprets it and is disabled: with OmneExtensions among your tools, enable it with OmneExtensions enable; without it, ask the person to enable it.`
    case 'held':
      return `The plugin ${plugin} is held, and does not interpret it now: with OmneExtensions among your tools, OmneExtensions show tells why; without it, ask the person to look at it.`
    case 'other':
      return `${nothing}. ${plugin} ${version} came with this deployment and does, but another plugin of the name ${plugin} is held.`
  }
}

function standingText(convention: string, stands: ConventionStands): string {
  switch (stands.kind) {
    case 'in-effect': {
      const { says, skill } = stands
      const first =
        skill === undefined ? '' : ` Read the Skill ${skill} before you change anything in it.`
      return `It is in effect: ${says}${first}`
    }
    case 'not-installed':
      return whatIsMissing(convention, stands.stocked)
    case 'conflict':
      return `It is not in effect: ${stands.by.join(' and ')} interpret it differently, and neither counts until one of them is taken away.`
    case 'untold':
      return `Whether it is in effect cannot be told now: ${stands.reason}.`
  }
}

async function set(
  bound: BoundConventions,
  asked: Extract<ConventionArguments, { command: 'convention set' }>['params'],
): Promise<Answer> {
  const answer = await bound.set(asked)
  if (answer.kind !== 'declared') return fail(stopped(asked, answer))
  const { path, file, changed, stands } = answer
  const { convention } = asked
  const said = changed
    ? `done Workspace convention set\n${path} is declared as ${convention} in ${file}.`
    : `no-change Workspace convention set\n${path} was declared as ${convention} before.`
  return succeed(stands === null ? said : `${said} ${standingText(convention, stands)}`)
}

async function clear(
  bound: BoundConventions,
  asked: Extract<ConventionArguments, { command: 'convention clear' }>['params'],
): Promise<Answer> {
  const answer = await bound.clear(asked)
  switch (answer.kind) {
    case 'cleared': {
      const { path, convention, file, still } = answer
      const other =
        still === null ? '' : ` It still counts as ${still.convention}: ${still.file} says so.`
      return succeed(
        `done Workspace convention clear\n${path} is not declared as ${convention} in ${file} any more.${other}`,
      )
    }
    case 'not-here':
      return succeed(
        `done Workspace convention clear\n${answer.path} does not count as ${answer.convention} on this machine; ${answer.file} still says it.`,
      )
    case 'nothing':
      return succeed(
        `no-change Workspace convention clear\nNothing to take back is declared of ${answer.path} itself. What is declared of a directory above it counts for it: clear that one, or set this one to code. ${answer.files.join(' and ')} tell what is declared.`,
      )
    default:
      return fail(stopped(asked, answer))
  }
}

export const answerConvention = (
  bound: BoundConventions,
  args: ConventionArguments,
): Promise<Answer> =>
  args.command === 'convention set' ? set(bound, args.params) : clear(bound, args.params)

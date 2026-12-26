import {
  describeFacility,
  type FacilityDescriptor,
  type FacilityRequest,
  type FacilityResult,
} from '../facility.ts'
import type { ProcessHandle } from './command.ts'

export type TerminalRef = { readonly id: string; readonly generation: string }

export type TerminalInformation = {
  readonly terminal: TerminalRef
  readonly state: 'idle' | 'running' | 'invalid' | 'closed'
  readonly observedCwd: string
}

/** Where a retained terminal was opened and where it stands now; `openedWith` is what its opener keeps with it. */
export type AttachedTerminal = {
  readonly terminal: TerminalRef
  readonly startedIn: string
  readonly observedCwd: string
  readonly openedWith?: string
}

export interface TerminalRetention<P> {
  attach(
    request: FacilityRequest<P> & { readonly terminal: TerminalRef },
  ): Promise<FacilityResult<AttachedTerminal>>
  detach(
    request: FacilityRequest<P> & { readonly terminal: TerminalRef },
  ): Promise<FacilityResult<{ readonly status: 'confirmed' | 'unconfirmed' }>>
}

export type TerminalRetentionOperation = keyof TerminalRetention<unknown>

export interface TerminalFacility<P> {
  readonly retention?: TerminalRetention<P>
  create(
    request: FacilityRequest<P> & {
      readonly cwd: string
      readonly env: Readonly<Record<string, string>>
      readonly geometry?: { readonly columns: number; readonly rows: number }
      readonly retain?: 'scope'
      /** Given back to who attaches the terminal later; nothing here reads it. */
      readonly openedWith?: string
    },
  ): Promise<FacilityResult<{ readonly terminal: TerminalRef }>>
  execute(
    request: FacilityRequest<P> & {
      readonly terminal: TerminalRef
      readonly script: string
      readonly cwd?: string
      readonly env?: Readonly<Record<string, string>>
      readonly stdin?: Uint8Array
    },
  ): Promise<FacilityResult<ProcessHandle>>
  close(
    request: FacilityRequest<P> & { readonly terminal: TerminalRef },
  ): Promise<FacilityResult<{ readonly status: 'confirmed' | 'unconfirmed' }>>
  list(request: FacilityRequest<P>): Promise<FacilityResult<readonly TerminalInformation[]>>
}

declare module '../facility.ts' {
  interface EnvironmentFacilities {
    terminal: TerminalFacility<unknown>
  }
}

export const terminalFacility: FacilityDescriptor<'terminal'> = describeFacility('terminal', {
  create: 'guarded',
  execute: 'guarded',
  close: 'guarded',
  list: 'guarded',
})

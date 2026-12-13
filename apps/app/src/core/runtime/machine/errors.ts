import type { PairBrowser } from '@tamery/cli/src/machine/rpcs'
import { withMessage } from '@tamery/shared/errors/http'
import { Data, Schema } from 'effect'
import type { Rpc } from 'effect/rpc'

import { getNotPairedMessage } from './not-paired'
import type { MachineRoute } from './pairing'

export type MachineInfo = Rpc.Success<typeof PairBrowser>['info']

export type RelayTrouble = 'internet' | 'tamery'

export const RELAY_TROUBLES: Record<RelayTrouble, string> = {
  internet: 'This device is offline.',
  tamery: 'Tamery is unavailable right now.',
}

export const getRelayTrouble = (): RelayTrouble =>
  navigator.onLine ? 'tamery' : 'internet'

export type MachineTrouble =
  | { info: MachineInfo; state: 'outdated' }
  | { reason: 'denied' | 'stopped' | RelayTrouble; state: 'unreachable' }

export const isRelayTrouble = (reason: string): reason is RelayTrouble =>
  Object.hasOwn(RELAY_TROUBLES, reason)

export class MachineError extends Data.TaggedError('MachineError')<{
  isTeammate: boolean
  machineName: string
  message: string
  status: MachineTrouble
}> {}

export class MachineNotPairedError extends Data.TaggedError(
  'MachineNotPairedError'
)<{ connectionId: string; route: MachineRoute }> {
  override get message() {
    return getNotPairedMessage(this.route)
  }
}

export class UnconfirmedConnectionError extends Data.TaggedError(
  'UnconfirmedConnectionError'
)<{ connectionId: string; message: string }> {}

export class MachineUnreachable extends Data.TaggedError('MachineUnreachable')<{
  cause: unknown
  message: string
  relay: RelayTrouble | null
}> {}

export class RelayUnreached extends Data.TaggedError('RelayUnreached')<{
  cause: unknown
}> {}

export class MachineForgotten extends Schema.TaggedError<MachineForgotten>()(
  'MachineForgotten',
  { message: Schema.String }
) {}

export const isMachineFailure = (error: unknown) =>
  error instanceof MachineError ||
  error instanceof MachineForgotten ||
  error instanceof MachineNotPairedError ||
  error instanceof MachineUnreachable

export class FoundPasswordNotKept extends Schema.TaggedError<FoundPasswordNotKept>()(
  'FoundPasswordNotKept',
  withMessage(
    "The machine couldn't keep this database's saved password. Enter it in the connection."
  )
) {}

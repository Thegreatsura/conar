import type { MachineRoute } from './pairing'

export const getNotPairedMessage = ({
  isTeammate,
  name,
}: Pick<MachineRoute, 'isTeammate' | 'name'>) =>
  isTeammate
    ? 'Open it and click Connect to run it on a teammate’s computer.'
    : `Connect this app to ${name} in Settings → Machines.`

import type { MachineId } from '@tamery/shared/machine'
import { formatDistanceStrict } from 'date-fns'

import { parseMachineUrl } from '~/core/runtime/machine/client'

export const RUNNING_WITHIN_MS = 10 * 60 * 1000

interface NamedMachine {
  id: MachineId
  name: string
  seenAt: Date | null
  urls: readonly string[]
}

const getAddress = ({ urls }: NamedMachine) => {
  const origin = urls.map(parseMachineUrl).find((url) => url !== null)
  return origin ? (URL.parse(origin)?.host ?? null) : null
}

const getActivity = ({ seenAt }: NamedMachine, now: number) => {
  if (!seenAt) {
    return null
  }
  return now - seenAt.getTime() < RUNNING_WITHIN_MS
    ? 'active now'
    : `active ${formatDistanceStrict(seenAt, now, { addSuffix: true })}`
}

const DETAILS = [
  getAddress,
  getActivity,
  ({ id }: NamedMachine) => `ID ${id.slice(-6)}`,
]

export const getDistinguishingDetails = (
  machines: readonly NamedMachine[],
  now = Date.now()
) => {
  const details = new Map<MachineId, string>()
  for (const machine of machines) {
    const twins = machines.filter(({ name }) => name === machine.name)
    if (twins.length < 2) {
      continue
    }
    const parts = DETAILS.flatMap((detail) => {
      const values = twins.map((twin) => detail(twin, now))
      const value = detail(machine, now)
      return value !== null && new Set(values).size > 1 ? [value] : []
    })
    details.set(machine.id, parts.join(' · '))
  }
  return details
}

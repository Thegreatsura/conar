import { ComputerIcon } from '@hugeicons/core-free-icons'
import { Button } from '@tamery/ui/components/button'
import { IconEmpty } from '@tamery/ui/components/custom/icon-empty'
import { InlineCode } from '@tamery/ui/components/custom/inline-code'
import { LoadingContent } from '@tamery/ui/components/custom/loading-content'
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'

import { Link } from '~/components/link'
import { rpc } from '~/core/api/rpc'
import { FetchingReason } from '~/core/connection/fetching-reason'
import type { MachineRoute } from '~/core/runtime/machine/pairing'
import { useMachines } from '~/core/runtime/machine/pairing'

import { useConnectMachine } from './use-connect-machine'
import { useTeammateSharing } from './use-teammate-sharing'

const describeTeammateRoute = ({
  canStop,
  isLinkKnown,
  link,
  name,
}: {
  canStop: boolean
  isLinkKnown: boolean
  link: { ownerName: string; publicKey: string | null } | null | undefined
  name: ReactNode
}) => {
  if (isLinkKnown && !link) {
    return canStop
      ? 'It no longer runs there: stop it to pick another place.'
      : 'It no longer runs there: ask an editor to stop it.'
  }
  if (link && !link.publicKey) {
    return <>{name} is offline.</>
  }
  return (
    <>
      Connect to run queries through{' '}
      <span data-mask>{link?.ownerName ?? 'its owner'}</span>’s computer.
    </>
  )
}

export const MachineNotPaired = ({
  connectionId,
  route,
}: {
  connectionId: string
  route: MachineRoute
}) => {
  const sharing = useTeammateSharing(route.isTeammate ? connectionId : null)
  const listed = useMachines().find(({ id }) => id === route.machineId)
  const connect = useConnectMachine({
    machineId: route.machineId,
    urls: listed?.urls ?? [],
  })
  const { data: link, isSuccess: isLinkKnown } = useQuery({
    ...rpc.GetMachineLink.queryOptions({
      input: { machineId: route.machineId },
    }),
    enabled: route.isTeammate,
    refetchInterval: 10_000,
  })
  const name = (
    <span data-mask>{link ? `${link.ownerName}’s computer` : route.name}</span>
  )

  let description = route.isTeammate ? (
    describeTeammateRoute({ canStop: !!sharing, isLinkKnown, link, name })
  ) : (
    <>Connect this app to run queries on {name}.</>
  )
  if (connect.error) {
    description = <FetchingReason reason={connect.error.message} />
  } else if (connect.code && !route.isTeammate) {
    description = (
      <>
        Allow this app on {name} only if it shows{' '}
        <InlineCode>{connect.code}</InlineCode>.
      </>
    )
  } else if (!(listed || route.isTeammate)) {
    description = (
      <>No longer in your account: pick another place under Runs on.</>
    )
  }

  return (
    <div className="flex h-screen min-h-[inherit] flex-col">
      <IconEmpty
        icon={ComputerIcon}
        title={<>Runs on {name}</>}
        description={description}
      >
        <div className="flex gap-2">
          {!route.isTeammate && (
            <Button
              variant="outline"
              render={
                <Link
                  to="/settings/$section"
                  params={{ section: 'machines' }}
                />
              }
            >
              Machines
            </Button>
          )}
          {route.isTeammate && sharing && (
            <Button variant="outline" onClick={() => sharing.stop()}>
              Stop running it there
            </Button>
          )}
          <Button
            disabled={
              connect.isPending ||
              (route.isTeammate ? !link?.publicKey : !listed)
            }
            onClick={() => connect.connect()}
          >
            <LoadingContent loading={connect.isPending}>Connect</LoadingContent>
          </Button>
        </div>
      </IconEmpty>
    </div>
  )
}

import { useQuery } from '@tanstack/react-query'

import { rpc } from '~/core/api/rpc'

// WARN(contract): Never `staleTime: Infinity`: a series moves to a new version on the server, so focus and every answer refetch the names and prices shown.
export const chatModelsQuery = (agentIds: string[]) =>
  rpc.ListChatModels.queryOptions({ input: { agentIds }, staleTime: 60_000 })

/** WARN(sync): The ids chat-instance.ts asks with, agents on other computers too, or a computer reaching only those gets just Auto. */
export const useChatModels = (agentIds: readonly string[] | undefined) =>
  useQuery({
    ...chatModelsQuery([...(agentIds ?? [])]),
    enabled: agentIds !== undefined,
    throwOnError: false,
  })

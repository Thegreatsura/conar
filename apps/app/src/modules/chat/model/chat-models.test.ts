import { expect, mock, test } from 'bun:test'

const asked: { enabled: boolean; queryKey: unknown }[] = []
mock.module('@tanstack/react-query', () => ({
  useQuery: (options: { enabled: boolean; queryKey: unknown }) =>
    asked.push(options),
}))
mock.module('~/core/api/rpc', () => ({
  rpc: {
    ListChatModels: {
      queryOptions: ({ input }: { input: unknown }) => ({
        queryKey: ['ListChatModels', input],
      }),
    },
  },
}))

const { useChatModels } = await import('./chat-models')

test('the models listed are those of every reachable agent, including ones on other computers', () => {
  useChatModels(['agent-on-another-computer', 'agent-here'])
  expect(asked.at(-1)).toMatchObject({
    enabled: true,
    queryKey: [
      'ListChatModels',
      { agentIds: ['agent-on-another-computer', 'agent-here'] },
    ],
  })
})

test('models wait until every computer said which agents it runs', () => {
  useChatModels(undefined)
  expect(asked.at(-1)?.enabled).toBe(false)
})

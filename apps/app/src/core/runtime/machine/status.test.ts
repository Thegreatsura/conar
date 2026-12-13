import { beforeEach, expect, mock, test } from 'bun:test'

import { machineKey, MIN_MACHINE_PROTOCOL } from '@tamery/shared/machine'
import { machineLink } from '@tamery/shared/machine-link'
import { Effect } from 'effect'

import { isLoopbackUrl, parseMachineUrl } from './client'
import type { MachineInfo } from './errors'
import { MachineForgotten, MachineUnreachable } from './errors'
import type { MachinePairing } from './pairing'

const capture = mock((_event: string) => null)
const cleared = mock((_pairing: MachinePairing) => null)
const greeted: string[] = []
const unpaired: string[] = []
let answers = true
let failure: Error = new Error('unreachable')
const SECRET = 'secret-a'
const machineId = 'machine' as MachinePairing['machineId']
const pairingAt = (url: string, linkKey?: string): MachinePairing => ({
  browserId: 'browser-a',
  machineId,
  name: 'Laptop',
  secret: SECRET,
  url,
  ...(linkKey && { linkKey }),
})
let stored = pairingAt('https://mac.example.com')

const infoAt = (protocol: number): MachineInfo => ({
  id: 'machine',
  installer: 'npm',
  latestVersion: null,
  name: 'Laptop',
  protocol,
  version: '1.0.0',
})

mock.module('sonner', () => ({ toast: { error: () => null } }))
mock.module('~/core/analytics/posthog', () => ({ posthog: { capture } }))
mock.module('~/core/api/query-client', () => ({ queryClient: {} }))
mock.module('~/core/runtime/runtime', () => ({
  runtime: { runPromise: Effect.runPromise },
}))
mock.module('./client', () => ({
  isLoopbackUrl,
  machineCalls: ({ url }: { url: string }) => ({
    GreetMachine: ({ nonce }: { nonce: string }) => {
      greeted.push(url)
      return answers
        ? Effect.succeed({
            ...infoAt(MIN_MACHINE_PROTOCOL),
            proof: machineKey.proof(machineKey.hash(SECRET), nonce),
          })
        : Effect.fail(failure)
    },
    UnpairBrowser: () => Effect.sync(() => unpaired.push(url)),
  }),
  parseMachineUrl,
  toMachineAddress: (pairing: MachinePairing) => pairing,
}))
mock.module('./pairing', () => ({
  clearMachinePairing: cleared,
  MACHINE_QUERY_KEY: 'machine',
  machinePairings: { get: () => ({ [machineId]: stored }) },
}))

const { getMachineStatusMessage, statusQueryOptions, toStatus } =
  await import('./status')

test('a machine below the oldest protocol the app runs on is outdated and reported once', () => {
  expect(toStatus(infoAt(MIN_MACHINE_PROTOCOL - 1)).state).toBe('outdated')
  expect(toStatus(infoAt(MIN_MACHINE_PROTOCOL - 1)).state).toBe('outdated')
  expect(capture.mock.calls).toEqual([['machine_outdated']])
})

test('a machine on or above the oldest protocol the app runs on is connected', () => {
  expect(toStatus(infoAt(MIN_MACHINE_PROTOCOL)).state).toBe('connected')
  expect(toStatus(infoAt(MIN_MACHINE_PROTOCOL + 1)).state).toBe('connected')
})

beforeEach(() => {
  answers = true
  failure = new Error('unreachable')
  greeted.length = 0
  unpaired.length = 0
  cleared.mockClear()
})

const checkStatus = (pairing: MachinePairing) => {
  stored = pairing
  // WARN(cast): The query function reads only its signal.
  const check = statusQueryOptions(pairing).queryFn as (context: {
    signal: AbortSignal
  }) => Promise<unknown>
  return check({ signal: new AbortController().signal })
}

test.each<[string, string?]>([
  [machineLink.origin(machineId), 'link-key'],
  ['http://127.0.0.1:26382'],
])('a pairing at %s is kept and checked there', async (url, linkKey) => {
  const pairing = pairingAt(url, linkKey)
  expect(await checkStatus(pairing)).toMatchObject({ state: 'connected' })
  expect(greeted).toEqual([pairing.url])
  expect(cleared).not.toHaveBeenCalled()
})

test.each([
  'https://mac.example.com',
  'https://127.0.0.1:26380',
  'http://localhost:26380',
  'http://user:pass@127.0.0.1:26380',
])(
  'a pairing at %s is revoked there, then forgotten with no status call',
  async (url) => {
    const pairing = pairingAt(url)
    const forgotten = await checkStatus(pairing).catch((error) => error)

    expect(forgotten).toBeInstanceOf(MachineForgotten)
    expect(String(forgotten)).toContain('Update Tamery on Laptop')
    expect(String(forgotten)).not.toContain('unpair-all')
    expect(greeted).toEqual([url])
    expect(unpaired).toEqual([url])
    expect(cleared).toHaveBeenCalledWith(pairing)
  }
)

test('a pairing its machine no longer answers at is forgotten, saying the machine still accepts this browser', async () => {
  answers = false

  await expect(
    checkStatus(pairingAt('https://mac.example.com'))
  ).rejects.toThrow('`tamery machine unpair-all`')
  expect(unpaired).toEqual([])
  expect(cleared).toHaveBeenCalled()
})

test('a linked machine Tamery cannot relay to reads as Tamery being unavailable, not as a stopped machine', async () => {
  answers = false
  failure = new MachineUnreachable({
    cause: null,
    message: 'Tamery is unavailable right now.',
    relay: 'tamery',
  })

  const status = await checkStatus(
    pairingAt(machineLink.origin(machineId), 'link-key')
  )

  expect(status).toEqual({ reason: 'tamery', state: 'unreachable' })
  const message = getMachineStatusMessage({
    reason: 'tamery',
    state: 'unreachable',
  })
  expect(message).toContain('Tamery is unavailable')
  expect(message).not.toContain('Not running')
  expect(cleared).not.toHaveBeenCalled()
})

test('a link pairing an older version saved without its key asks to connect again', async () => {
  answers = false

  await expect(
    checkStatus(pairingAt(machineLink.origin(machineId)))
  ).rejects.toThrow('then connect again')
  expect(cleared).toHaveBeenCalled()
})

import { expect, test } from 'bun:test'

import { machineIdSchema } from '@tamery/shared/machine'

import { getDistinguishingDetails } from './machine-details'

const NOW = Date.parse('2026-12-12T20:00:00Z')
const machineAt = (
  id: string,
  { name = 'Valeriis-MacBook-Pro', port = 26_380, seenMinutesAgo = 1 } = {}
) => ({
  id: machineIdSchema.parse(`0190a1b2-0000-7000-8000-${id.padStart(12, '0')}`),
  name,
  seenAt: new Date(NOW - seenMinutesAgo * 60 * 1000),
  urls: [`http://127.0.0.1:${port}`],
})

test('a machine with a name of its own gets no details', () => {
  const details = getDistinguishingDetails(
    [machineAt('a1', { name: 'mac-a' }), machineAt('b2', { name: 'mac-b' })],
    NOW
  )
  expect(details.size).toBe(0)
})

test('machines sharing a name show only the details that differ between them', () => {
  const details = getDistinguishingDetails(
    [machineAt('a1'), machineAt('b2', { seenMinutesAgo: 3 * 60 })],
    NOW
  )
  expect(details.get(machineAt('a1').id)).toBe('active now · ID 0000a1')
  expect(details.get(machineAt('b2').id)).toBe('active 3 hours ago · ID 0000b2')
})

test('machines sharing a name on other ports show the address too', () => {
  const details = getDistinguishingDetails(
    [
      machineAt('a1'),
      machineAt('b2', { port: 26_381 }),
      machineAt('c3', { name: 'other' }),
    ],
    NOW
  )
  expect(details.get(machineAt('a1').id)).toBe('127.0.0.1:26380 · ID 0000a1')
  expect(details.get(machineAt('b2').id)).toBe('127.0.0.1:26381 · ID 0000b2')
  expect(details.has(machineAt('c3').id)).toBe(false)
})

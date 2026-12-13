import { expect, test } from 'bun:test'

import { shortenMiddle } from './printable'

test('a name over the limit keeps its start and its distinct end, so runner-01 and runner-02 stay apart', () => {
  const base = `build-${'x'.repeat(120)}-replica-runner`
  const one = shortenMiddle(`${base}-01`, 100)
  const two = shortenMiddle(`${base}-02`, 100)

  expect(one).toHaveLength(100)
  expect(one).toStartWith('build-x')
  expect(one).toEndWith('-replica-runner-01')
  expect(one).toContain('…')
  expect(two).toEndWith('-replica-runner-02')
  expect(one).not.toBe(two)
})

test('a name within the limit stays as it is', () => {
  expect(shortenMiddle('Valeriis-MacBook-Pro', 100)).toBe(
    'Valeriis-MacBook-Pro'
  )
  expect(shortenMiddle('a'.repeat(100), 100)).toBe('a'.repeat(100))
})

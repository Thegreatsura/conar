import { expect, test } from 'bun:test'
import { PassThrough } from 'node:stream'

import { confirm } from '@clack/prompts'
import { Effect } from 'effect'

import {
  closePrompt,
  dropTypeAhead,
  oneAtATime,
  sayInTerminal,
} from './terminal-question'

test('a line printed while a terminal question is open waits until it closes, so the prompt never redraws over it', async () => {
  const printed: string[] = []
  await Effect.runPromise(
    oneAtATime.withPermits(1)(
      Effect.gen(function* questionOpen() {
        yield* sayInTerminal(() => printed.push('Did not allow Chrome.'))
        yield* Effect.sleep('20 millis')
        expect(printed).toStrictEqual([])
      })
    )
  )
  await Effect.runPromise(Effect.sleep('20 millis'))
  expect(printed).toStrictEqual(['Did not allow Chrome.'])
})

test.each([
  [true, 'Yes'],
  [false, 'No'],
])(
  'a question answered in another terminal (%p) closes showing that answer',
  async (answer, shown) => {
    const input = new PassThrough()
    const output = new PassThrough()
    let lastFrame = ''
    output.on('data', (chunk) => {
      if (String(chunk).includes('Allow?')) {
        lastFrame = String(chunk)
      }
    })
    const asked = confirm({
      initialValue: !answer,
      input,
      message: 'Allow?',
      output,
    })
    closePrompt(input, answer)

    expect(await asked).toBe(answer)
    expect(lastFrame).toEndWith(shown)
    expect(lastFrame).not.toContain(' / ')
  }
)

test('a key typed before a question opens never answers it, and a key typed after still does', async () => {
  const rawModes: boolean[] = []
  const input = Object.assign(new PassThrough(), {
    setRawMode: (mode: boolean) => rawModes.push(mode),
  })
  input.write('y')
  await Effect.runPromise(dropTypeAhead(input))
  expect(input.read()).toBeNull()
  input.write('n')
  expect(String(input.read())).toBe('n')
  expect(rawModes).toStrictEqual([true, false])
})

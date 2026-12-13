import process from 'node:process'

import { confirm, isCancel, log } from '@clack/prompts'
import { Effect, Semaphore } from 'effect'

import { paint } from '../paint'

export const oneAtATime = Semaphore.makeUnsafe(1)

const TYPE_AHEAD_MS = 50

/** WARN(security): A key typed before a question opens would answer it, so a stray `y` grants access: flowing with no listener drops what waits. */
export const dropTypeAhead = (
  input: NodeJS.ReadableStream & { setRawMode: (mode: boolean) => unknown }
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      input.setRawMode(true)
      input.resume()
    }),
    () => Effect.sleep(TYPE_AHEAD_MS),
    () =>
      Effect.sync(() => {
        input.pause()
        input.setRawMode(false)
      })
  )

const CANCEL_KEY = { ctrl: true, name: 'c', sequence: '\u0003' }

/** WARN(engine): clack leaves a prompt its own `signal` aborts drawn as open, so a key closes it: Escape reads as a cursor key and flips a yes/no. */
export const closePrompt = (
  input: NodeJS.EventEmitter,
  answer: boolean | null
) => {
  const letter = answer ? 'y' : 'n'
  const key = answer === null ? CANCEL_KEY : { name: letter, sequence: letter }
  input.emit('keypress', key.sequence, key)
}

const dismissPrompt = (answer: boolean | null) => {
  // WARN(security): Only while `oneAtATime` holds this question open, so the key never answers another prompt.
  closePrompt(process.stdin, answer)
  log.message(
    paint.dim(
      answer === null
        ? 'Closed here: answered in another terminal, or nobody answered in time.'
        : 'Closed here: answered in another terminal.'
    )
  )
}

/** WARN(engine): clack redraws an open prompt over a line printed meanwhile and loses it, so the line waits for the prompt to close. */
export const sayInTerminal = (say: () => void) =>
  Effect.asVoid(Effect.forkDetach(oneAtATime.withPermits(1)(Effect.sync(say))))

/** WARN(security): No is preselected, so Enter never grants access to a request the user did not read. */
export const askInTerminal = (
  message: string,
  getAnswerElsewhere: () => boolean | null = () => null
) => {
  const dismiss = () => dismissPrompt(getAnswerElsewhere())
  return oneAtATime.withPermits(1)(
    dropTypeAhead(process.stdin).pipe(
      Effect.andThen(
        Effect.promise(async (signal) => {
          signal.addEventListener('abort', dismiss, { once: true })
          const answer = await confirm({ initialValue: false, message })
          signal.removeEventListener('abort', dismiss)
          return isCancel(answer) ? null : answer
        })
      )
    )
  )
}

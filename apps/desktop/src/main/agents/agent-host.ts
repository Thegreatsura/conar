import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'

import type { AcpEvent } from '@tamery/ai/agent/acp-chunks'
import {
  ASK_DETAILS_LIMIT,
  describeAsk,
  toolKind,
} from '@tamery/ai/agent/acp-chunks'
import {
  AGENT_BUSY_ERROR,
  AGENT_HOST_FULL_ERROR,
  AGENT_SIGNED_OUT_ERROR,
} from '@tamery/shared/ai/provider'
import type {
  RemoteAgentAnswer,
  RemoteAgentItem,
  RemoteAgentPrompt,
} from '@tamery/shared/ai/remote-agent'
import { REMOTE_MESSAGE_LENGTH } from '@tamery/shared/ai/remote-agent'
import { AgentsOff } from '@tamery/shared/errors/machine'
import { redactSecrets } from '@tamery/shared/telemetry/sanitize-log'
import type { Cause } from 'effect'
import { Context, Effect, FiberMap, Layer, Queue, Result, Stream } from 'effect'
import { SecureRandom } from 'effect/crypto'
import type { MessageBoxOptions } from 'electron'
import { app, BrowserWindow, dialog, shell } from 'electron'

import { createPrivateStore } from '../keys/private-store'
import { notifyUnfocused } from '../windows/notify'
import { Acp } from './acp'
import type { AcpAnswer } from './acp'
import { agentFolder, listAgents } from './acp-agents'
import type { Decide } from './acp-session'

const ASK_TIME = '2 minutes'
const QUIET_MINUTES = 10
// WARN(sync): With `BATCH_WITHIN` in apps/cli/src/machine/link.ts, keeps every turn's pushes under the user's `PushMachineRelay` limit; `AGENT_HOST_FULL_ERROR` names it.
const MAX_TURNS = 3

/** WARN(contract): On by default, so an agent added here answers on the user's other devices; Settings → AI turns it off. */
const store = createPrivateStore<{ hosting: boolean }>({
  defaults: { hosting: true },
  name: 'agent-host',
})

export interface AgentHostStatus {
  active: number
  folder: string
  hosting: boolean
}

export interface AgentAskDecided {
  approved: boolean
  kind: string
  long: boolean
  openedAll: boolean
}

const toWindows = (channel: string, payload: unknown) => {
  for (const win of BrowserWindow.getAllWindows()) {
    win.webContents.send(channel, payload)
  }
}

const getParent = () =>
  BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0]

const SHOW_ALL = 2

/** WARN(security): Removed once the ask is answered; only this user reads it, as it can hold what the agent would run with its secrets. */
const openWholeAsk = (asked: string) =>
  Effect.acquireRelease(
    Effect.promise(() =>
      mkdtemp(path.join(app.getPath('temp'), 'tamery-ask-'))
    ),
    (folder) =>
      Effect.promise(() => rm(folder, { force: true, recursive: true }))
  ).pipe(
    Effect.andThen((folder) =>
      Effect.promise(async () => {
        const file = path.join(folder, 'Request.txt')
        await writeFile(file, asked, { mode: 0o600 })
        await shell.openPath(file)
      })
    ),
    Effect.ignoreCause
  )

/** WARN(security): A turn from another device is answered only here, Don’t Allow by default; declined unanswered, windowless or ended. */
const askHere =
  (agentName: string, from: string, stopped: AbortSignal): Decide =>
  (toolCall, signal) =>
    Effect.suspend(() => {
      const asked = describeAsk(toolCall)
      const parent = getParent()
      // WARN(engine): macOS runs a box without a parent synchronously, blocking main and ignoring `signal`.
      if (!parent || stopped.aborted) {
        return Effect.succeed(false)
      }
      // WARN(security): Never the tool's title or details: Notification Center keeps them, and a command can carry secrets.
      notifyUnfocused({
        body: `From ${from}. Click to answer.`,
        title: `${agentName} asks for your permission`,
      })
      const hidden = asked.length - ASK_DETAILS_LIMIT
      const detail = [
        hidden > 0
          ? `${asked.slice(0, ASK_DETAILS_LIMIT)}\n…\n\n${hidden.toLocaleString('en-US')} more characters in Show All.`
          : asked,
        `From ${from}.`,
      ]
        .filter(Boolean)
        .join('\n\n')
      let openedAll = false
      const answer = Effect.promise(async (interrupted) => {
        const ended = AbortSignal.any([signal, stopped, interrupted])
        const { response } = await dialog.showMessageBox(parent, {
          buttons: [
            'Don’t Allow',
            'Allow',
            ...(hidden > 0 ? ['Show All…'] : []),
          ],
          cancelId: 0,
          defaultId: 0,
          detail,
          message: `Allow ${agentName} to ${toolCall.title ?? 'use a tool'}?`,
          signal: ended,
          type: 'question',
        } satisfies MessageBoxOptions)
        return { ended: ended.aborted, response }
      })
      return answer.pipe(
        Effect.tap(({ ended, response }) => {
          if (response !== SHOW_ALL || ended) {
            return Effect.void
          }
          openedAll = true
          return openWholeAsk(asked)
        }),
        Effect.repeat({
          while: ({ ended, response }) => response === SHOW_ALL && !ended,
        }),
        Effect.map(({ ended, response }) => {
          const approved = response === 1
          if (!ended) {
            toWindows('agentHost.decided', {
              approved,
              kind: toolKind(toolCall.kind) ?? 'other',
              long: hidden > 0,
              openedAll,
            } satisfies AgentAskDecided)
          }
          return approved
        }),
        Effect.scoped
      )
    }).pipe(
      Effect.timeoutOrElse({
        duration: ASK_TIME,
        orElse: () => Effect.succeed(false),
      })
    )

const confirm = (
  options: Pick<MessageBoxOptions, 'detail' | 'message'> & { allow: string }
) =>
  Effect.suspend(() => {
    const parent = getParent()
    if (!parent) {
      return Effect.succeed(false)
    }
    notifyUnfocused({
      body: 'Click to answer.',
      title: options.message,
    })
    return Effect.promise((signal) =>
      dialog.showMessageBox(parent, {
        buttons: ['Don’t Allow', options.allow],
        cancelId: 0,
        defaultId: 0,
        detail: options.detail,
        message: options.message,
        signal,
        type: 'question',
      } satisfies MessageBoxOptions)
    ).pipe(Effect.map(({ response }) => response === 1))
  })

const confirmHosting = confirm({
  allow: 'Turn On',
  detail: 'Each Allow is still asked here.',
  message: 'Let your other devices chat with agents here?',
})

const KEPT_FAILURES = new Set([AGENT_BUSY_ERROR, AGENT_SIGNED_OUT_ERROR])

const failed = (message: string): RemoteAgentItem => ({
  answer: { kind: 'failed', message },
  kind: 'answer',
})

/** WARN(security): A failure's own text can carry the agent's stderr, with tokens or paths, so another device gets only Tamery's words. */
const toRemoteAnswer = (
  agentName: string,
  reply: Result.Result<AcpAnswer, { message: string }>
): RemoteAgentAnswer => {
  if (Result.isSuccess(reply)) {
    return reply.success.kind === 'failed'
      ? {
          kind: 'failed',
          message: reply.success.message.slice(0, REMOTE_MESSAGE_LENGTH),
        }
      : reply.success
  }
  const { message } = reply.failure
  return {
    kind: 'failed',
    message: KEPT_FAILURES.has(message)
      ? message
      : `${agentName} failed. See Tamery on its computer.`,
  }
}

const make = Effect.gen(function* makeAgentHost() {
  const acp = yield* Acp
  const turns = yield* FiberMap.make<string>()
  let active = 0

  const getStatus = (): AgentHostStatus => ({
    active,
    folder: agentFolder.path(),
    hosting: store.get('hosting'),
  })

  const publish = () => {
    const status = getStatus()
    toWindows('agentHost.status', status)
    return status
  }

  const runTurn = ({
    agentName,
    from,
    items,
    prompt,
  }: {
    agentName: string
    from: string
    items: Queue.Queue<RemoteAgentItem, Cause.Done>
    prompt: RemoteAgentPrompt
  }) => {
    const stopped = new AbortController()
    // WARN(cast): `AcpEvent` updates are ACP's own JSON objects, which the wire carries as records.
    const send = (event: AcpEvent) =>
      Queue.offerUnsafe(items, {
        event: event as Extract<RemoteAgentItem, { kind: 'event' }>['event'],
        kind: 'event',
      })
    return acp
      .remote(prompt, send, askHere(agentName, from, stopped.signal))
      .pipe(
        // WARN(race): Close its open box before ACP's stop, which waits for the agent: an Allow meanwhile would still run the tool.
        Effect.onInterrupt(() =>
          Effect.andThen(
            Effect.sync(() => stopped.abort()),
            acp.cancel(prompt.chatId)
          )
        ),
        Effect.result,
        Effect.tap((reply) =>
          Result.isFailure(reply)
            ? Effect.logWarning('A turn from another device failed', {
                agentId: prompt.agentId,
                message: redactSecrets(reply.failure.message),
              })
            : Effect.void
        ),
        Effect.andThen((reply) =>
          Queue.offer(items, {
            answer: toRemoteAnswer(agentName, reply),
            kind: 'answer',
          })
        ),
        Effect.ensuring(
          Effect.andThen(
            Queue.end(items),
            Effect.sync(() => {
              stopped.abort()
              active -= 1
              publish()
            })
          )
        )
      )
  }

  return {
    /** WARN(security): A pairing gets agents only through this box or the pairing box's own checkbox, never with its queries. */
    allowDevice: (from: string) =>
      confirm({
        allow: 'Allow',
        detail: 'Agents run as you and can reach your files.',
        message: `Let ${from} chat with agents here?`,
      }),
    list: Effect.sync(() =>
      store.get('hosting') ? listAgents().map(({ id }) => id) : null
    ),
    pickFolder: Effect.fn(function* pickFolder() {
      const parent = getParent()
      const options = {
        buttonLabel: 'Use Folder',
        defaultPath: agentFolder.path(),
        message: 'Agents start chats from your other devices in this folder.',
        properties: ['openDirectory', 'createDirectory'],
      } satisfies Electron.OpenDialogOptions
      const picked = yield* Effect.promise(() =>
        parent
          ? dialog.showOpenDialog(parent, options)
          : dialog.showOpenDialog(options)
      )
      const [folder] = picked.filePaths
      if (!picked.canceled && folder) {
        agentFolder.set(folder)
      }
      return publish()
    }),
    run: (
      prompt: RemoteAgentPrompt,
      from: string
    ): Stream.Stream<RemoteAgentItem, AgentsOff> =>
      Stream.unwrap(
        Effect.gen(function* run() {
          if (!store.get('hosting')) {
            return Stream.fail(new AgentsOff())
          }
          if (active >= MAX_TURNS) {
            return Stream.make(failed(AGENT_HOST_FULL_ERROR))
          }
          active += 1
          publish()
          const agentName =
            listAgents().find(({ id }) => id === prompt.agentId)?.name ??
            'Your agent'
          const id = SecureRandom.uuidV7Unsafe()
          const items = yield* Queue.unbounded<RemoteAgentItem, Cause.Done>()
          yield* FiberMap.run(
            turns,
            id,
            runTurn({ agentName, from, items, prompt })
          )
          yield* Effect.addFinalizer(() => FiberMap.remove(turns, id))
          // WARN(security): A relay that never passes the other device's Stop, or an agent that hangs while the link's heartbeat goes on, still ends here.
          return Stream.fromQueue(items).pipe(
            Stream.timeoutOrElse({
              duration: `${QUIET_MINUTES} minutes`,
              orElse: () =>
                Stream.make(
                  failed(
                    `${agentName} sent nothing for ${QUIET_MINUTES} minutes, so it was stopped.`
                  )
                ),
            })
          )
        })
      ),
    /** WARN(security): Turning it off stops every turn another device started here, not only the next ones; turning it back on is asked in main. */
    setHosting: Effect.fn(function* setHosting(hosting: boolean) {
      if (hosting && !store.get('hosting') && !(yield* confirmHosting)) {
        return publish()
      }
      store.set('hosting', hosting)
      if (!hosting) {
        yield* FiberMap.clear(turns)
      }
      return publish()
    }),
    status: () => Effect.sync(getStatus),
  }
})

export class AgentHost extends Context.Service<
  AgentHost,
  Effect.Success<typeof make>
>()('desktop/AgentHost') {
  static readonly layer = Layer.effect(this, make)
}

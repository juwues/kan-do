/**
 * @module lib/timerWriter
 * @description Which device writes a running Jetzt timer when several devices share the data file (#1343, D1 B).
 * The device that put the task into Jetzt writes it; it leaves a stamp `{ device, at }` in `tasks-store.timerWriters`
 * with each of its timer writes. Every other device that has the board open shows the running time and writes
 * nothing for it, until the stamp is `TIMER_HANDOVER_MS` old: then it may take the timer over, after one fresh look
 * at the data file (the timer driver makes it). Plain TypeScript, imports no store.
 */

/** How long the writing device may stay silent before another device takes its timer over. */
export const TIMER_HANDOVER_MS = 120_000

/** The device that writes a task's timer and when it last wrote it (epoch ms, that device's clock). */
export interface TimerWriter {
  device: string
  at: number
}

/** `write`: this device writes the timer. `view`: another device does. `handover`: the other one went quiet. */
export type TimerWriteDecision = 'write' | 'view' | 'handover'

/** A stored stamp as a trusted value: anything malformed reads as none (and none means this device writes). */
export function sanitizeTimerWriter(raw: unknown): TimerWriter | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const { device, at } = raw as { device?: unknown; at?: unknown }
  if (typeof device !== 'string' || device === '' || typeof at !== 'number' || !Number.isFinite(at)) return null
  return { device, at }
}

/**
 * Whether `device` writes the timer whose stamp is `stamp`, at `now`. A device without an id (web: no shared file)
 * always writes, and so does every device for a task without a valid stamp (data from before #1343). A stamp further
 * in the future than the hand-over window (the other device's clock runs ahead) counts as quiet.
 */
export function timerWriteDecision(stamp: TimerWriter | null, device: string, now: number): TimerWriteDecision {
  if (!device || !stamp || stamp.device === device) return 'write'
  const age = now - stamp.at
  return age >= TIMER_HANDOVER_MS || age < -TIMER_HANDOVER_MS ? 'handover' : 'view'
}

/**
 * The timers whose write waits for a look at the data file (runtime only; the timer driver fills it). The work-session
 * tracker writes nothing while one is pending: after a silence, the look decides whether this device still writes.
 */
export const pendingTimerLooks = new Set<string>()

import type { Board, ClockPoint, Game, Settings, Template, Applied } from './types.ts'

export type Role = 'host' | 'remote' | 'tv'
export type Snapshot = {
  type: 'snapshot'
  now: number
  game: Game | null
  owner?: boolean
  templates?: Template[]
  history?: Game[]
  settings?: Settings
  addresses?: string[]
  link?: string
  paired?: boolean
  replacement?: boolean
  showing?: boolean
  shownId?: string
  phase?: Game['phase']
  version?: string
  board?: Board
  restored?: boolean
}

export type Message =
  | Snapshot
  | Applied
  | { type: 'sync'; clock: ClockPoint; now: number }
  | { type: 'confirmed'; commandId: string; backup?: object }
  | { type: 'rejected'; commandId?: string; message: string }
  | { type: 'pending' | 'warn' | 'focus' | 'revoked' }
  | { type: 'paired'; token: string }

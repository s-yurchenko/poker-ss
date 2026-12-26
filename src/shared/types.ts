export type Phase = 'draft' | 'playing' | 'between_stages' | 'settlement' | 'completed'
export type Level = { id: string; min: number; sb: number; bb: number; rest: boolean }
export type Stage = {
  id: string
  title: string
  stack: number
  price: number
  rebuys: boolean
  rebuy: number
  chips: number
  until: number
  levels: Level[]
}
export type AwardType = { id: string; name: string; amount: number }
export type Rules = {
  schemaVersion: 1
  name: string
  shares: number[]
  stages: Stage[]
  awardTypes?: AwardType[]
}
export type Template = { id: string; rules: Rules }
export type Player = { id: string; name: string }
export type Action = {
  id: string
  type: 'buy' | 'rebuy' | 'out' | 'undo'
  playerId: string
  amount: number
  chips: number
  at: number
  targetId?: string
}
export type Round = { stageId: string; bonus: Record<string, number>; actions: Action[] }
export type ClockPoint = { index: number; remainingMs: number; running: boolean; savedAt: number; warned: boolean }
export type Clock = ClockPoint & { previous?: ClockPoint }
export type Award = {
  id: string
  playerId: string
  name: string
  amount: number
  typeId?: string
  count?: number
}
export type Game = {
  schemaVersion: 1
  id: string
  sourceId?: string
  title: string
  phase: Phase
  revision: number
  rules: Rules
  players: Player[]
  rounds: Round[]
  clock: Clock | null
  bonus: Record<string, number>
  awards: Award[]
  prizes: Record<string, number>
  manual: boolean
  percentages?: Record<string, number>
  createdAt: number
  startedAt: number | null
  endedAt: number | null
  completedAt: number | null
}
export type Settings = { sound: boolean; volume: number }
export type Command = {
  gameId: string
  commandId: string
  expectedRevision: number
  stageId?: string
  type: string
  payload: Record<string, unknown>
}
export type Applied = {
  type: 'applied'
  gameId: string
  commandId: string
  revision: number
  result: Record<string, unknown>
}
export type Row = {
  playerId: string
  name: string
  fees: number
  prize: number
  award: number
  payout: number
  net: number
}
export type Totals = { rows: Row[]; balance: number; available: number; bank: number; winnerId: string | null }
export type Send = (type: string, payload?: Record<string, unknown>) => Promise<boolean>
export type Board = {
  status: 'waiting' | 'playing' | 'between_stages' | 'settlement' | 'results'
  title?: string
  stage?: string
  clock?: ClockPoint
  level?: Level
  number?: number
  next?: Level
  cutoff?: boolean
  until?: number
  results?: { name: string; place: number | null; payout: number }[]
}

import type { DatabaseSync } from 'node:sqlite'

export const MAX_EDGE_DEPTH: number
export const DEFAULT_EDGE_DEPTH: number

export interface FileMigrationReport {
  readonly contextsMigrated: number
  readonly goalsMigrated: number
  readonly goalStoreSkipped: number
  readonly invalidSkipped: number
}

export interface MemoryEdgeInput {
  readonly fromType: string
  readonly fromId: string
  readonly edge: string
  readonly toType: string
  readonly toId: string
}

export interface TraversedNode {
  readonly type: string
  readonly id: string
  readonly depth: number
}

export interface TraversedEdge {
  readonly from_type: string
  readonly from_id: string
  readonly edge: string
  readonly to_type: string
  readonly to_id: string
  readonly depth: number
}

export interface TraversalResult {
  readonly nodes: TraversedNode[]
  readonly edges: TraversedEdge[]
  readonly max_depth: number
}

export interface MemoryStoreInput {
  readonly namespace: string
  readonly key: string
  readonly value: string
  readonly metadata?: string | null | undefined
  readonly expires_at?: string | null | undefined
  readonly event_id?: string | null | undefined
  readonly nowIso?: string | undefined
}

export type MemoryStoreResult =
  | {
      readonly ok: true
      readonly status: 'stored' | 'replayed'
      readonly replayed: boolean
      readonly namespace: string
      readonly key: string
      readonly version: number | null
      readonly event_id: string | null
    }
  | {
      readonly ok: false
      readonly status: 'conflict'
      readonly code: 'event_id_collision'
      readonly replayed: false
      readonly namespace: string
      readonly key: string
      readonly existing_key: string
      readonly version: null
      readonly event_id: string
    }

export interface MemoryForgetResult {
  readonly ok: true
  readonly deleted: boolean
  readonly history_deleted: number
  readonly namespace: string
  readonly key: string
}

export interface MemoryHistoryEntry {
  readonly id: number
  readonly namespace: string
  readonly key: string
  readonly version: number
  readonly previous_value: string | null
  readonly new_value: string
  readonly previous_metadata: string | null
  readonly new_metadata: string | null
  readonly event_id: string | null
  readonly created_at: string
}

export declare function isGoalStoreRecord(record: unknown): boolean

export declare function ensureUnifiedSchema(db: DatabaseSync): void

export declare function openUnifiedMemoryStore(workspaceDir: string): DatabaseSync

export declare function storeMemoryEntry(
  db: DatabaseSync,
  input: MemoryStoreInput,
): MemoryStoreResult

export declare function forgetMemoryEntry(
  db: DatabaseSync,
  args: { readonly namespace: string; readonly key: string },
): MemoryForgetResult

export declare function getMemoryHistory(
  db: DatabaseSync,
  args: { readonly namespace: string; readonly key: string; readonly limit?: number },
): MemoryHistoryEntry[]

export declare function saveContextCheckpoint(
  db: DatabaseSync,
  record: Record<string, unknown>,
): void

export declare function getContextCheckpoint(
  db: DatabaseSync,
  namespace: string,
  sessionId: string,
): Record<string, unknown> | null

export declare function savePersistenceRecord(
  db: DatabaseSync,
  namespace: string,
  key: string,
  payload: unknown,
): void

export declare function getPersistenceRecord(
  db: DatabaseSync,
  namespace: string,
  key: string,
): unknown

export declare function listPersistenceKeys(db: DatabaseSync, namespace: string): string[]

export declare function saveManualGoal(db: DatabaseSync, goal: Record<string, unknown>): void

export declare function getManualGoal(db: DatabaseSync, id: string): Record<string, unknown> | null

export declare function getLatestManualGoal(db: DatabaseSync): Record<string, unknown> | null

export declare function addMemoryEdge(
  db: DatabaseSync,
  edge: MemoryEdgeInput,
): { readonly created: boolean }

export declare function clampEdgeDepth(maxDepth: unknown): number

export declare function traverseMemoryEdges(
  db: DatabaseSync,
  args: { readonly fromType: string; readonly fromId: string; readonly maxDepth?: unknown },
): TraversalResult

export declare function readContextFile(
  workspaceDir: string,
  namespace: string,
  sessionId: string,
): Record<string, unknown> | null

export declare function writeContextFile(
  workspaceDir: string,
  record: Record<string, unknown>,
): boolean

export declare function writePersistenceFile(
  workspaceDir: string,
  namespace: string,
  key: string,
  payload: unknown,
): boolean

export declare function readPersistenceFile(
  workspaceDir: string,
  namespace: string,
  key: string,
): unknown

export declare function readGoalFile(
  workspaceDir: string,
  id: string,
): Record<string, unknown> | null

export declare function writeGoalFile(workspaceDir: string, goal: Record<string, unknown>): boolean

export declare function readLatestGoalFile(workspaceDir: string): Record<string, unknown> | null

export declare function migrateFileBackedStores(workspaceDir: string): FileMigrationReport

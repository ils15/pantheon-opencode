export const ARTIFACT_ROOTS: readonly ['.pantheon/deepwork', '.pantheon/reports', 'docs/adr']
export const ARTIFACT_FILE_EXTENSIONS: readonly ['.md', '.markdown']
export const MAX_PATH_LENGTH: number
export const MAX_ARTIFACT_BYTES: number

export type PathCheckResult = { ok: true; path: string } | { ok: false; error: string }

export function isWithinArtifactRoots(path: string): boolean
export function validateWorkspaceRelativePath(value: unknown): PathCheckResult
export function validateArtifactDirPath(value: unknown): PathCheckResult
export function validateNestedArtifactDirPath(parent: unknown, value: unknown): PathCheckResult
export function validateArtifactFilePath(value: unknown): PathCheckResult

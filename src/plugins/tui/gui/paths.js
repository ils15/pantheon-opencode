'use strict'

/**
 * Workspace path guards for the Pantheon Cockpit plugin (defense-in-depth).
 *
 * The host Workspace service already confines reads to the active workspace;
 * these checks reject traversal, absolute/drive paths, control characters and
 * paths outside the documented Pantheon artifact roots before any Workspace
 * or server RPC call. The server-side RPC implementation must also confine
 * reads on its side.
 */

const ARTIFACT_ROOTS = Object.freeze(['.pantheon/deepwork', '.pantheon/reports', 'docs/adr'])
const ARTIFACT_FILE_EXTENSIONS = Object.freeze(['.md', '.markdown'])
const MAX_PATH_LENGTH = 512
const MAX_ARTIFACT_BYTES = 512 * 1024

function hasControlChars(value) {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

function validateWorkspaceRelativePath(value) {
  if (typeof value !== 'string') {
    return { ok: false, error: 'path must be a string' }
  }
  if (value.length === 0 || value.length > MAX_PATH_LENGTH) {
    return { ok: false, error: `path length must be between 1 and ${MAX_PATH_LENGTH}` }
  }
  if (hasControlChars(value)) {
    return { ok: false, error: 'path contains control characters' }
  }
  if (value.includes('\\')) {
    return { ok: false, error: 'path must use forward slashes' }
  }
  if (value.startsWith('/') || /^[A-Za-z]:/.test(value) || value.startsWith('~')) {
    return { ok: false, error: 'path must be workspace-relative, not absolute' }
  }
  const parts = value.split('/')
  if (parts.some((part) => part.length === 0 || part === '.' || part === '..')) {
    return { ok: false, error: 'path must not contain empty, "." or ".." segments' }
  }
  return { ok: true, path: parts.join('/') }
}

function isWithinArtifactRoots(path) {
  return ARTIFACT_ROOTS.some((root) => path === root || path.startsWith(`${root}/`))
}

function validateArtifactDirPath(value) {
  const checked = validateWorkspaceRelativePath(value)
  if (!checked.ok) return checked
  if (!isWithinArtifactRoots(checked.path)) {
    return { ok: false, error: 'path is outside the allowed Pantheon artifact roots' }
  }
  return checked
}

function validateNestedArtifactDirPath(parent, value) {
  const parentChecked = validateArtifactDirPath(parent)
  if (!parentChecked.ok) return parentChecked
  const checked = validateArtifactDirPath(value)
  if (!checked.ok) return checked
  if (!checked.path.startsWith(`${parentChecked.path}/`)) {
    return { ok: false, error: 'nested path escapes its artifact directory' }
  }
  return checked
}

function validateArtifactFilePath(value) {
  const checked = validateWorkspaceRelativePath(value)
  if (!checked.ok) return checked
  if (!isWithinArtifactRoots(checked.path)) {
    return { ok: false, error: 'path is outside the allowed Pantheon artifact roots' }
  }
  if (!ARTIFACT_ROOTS.some((root) => checked.path.startsWith(`${root}/`))) {
    return { ok: false, error: 'artifact path must name a file under an allowed root' }
  }
  const lower = checked.path.toLowerCase()
  if (!ARTIFACT_FILE_EXTENSIONS.some((extension) => lower.endsWith(extension))) {
    return { ok: false, error: 'artifact path must end in .md or .markdown' }
  }
  return checked
}

module.exports = {
  ARTIFACT_ROOTS,
  MAX_PATH_LENGTH,
  MAX_ARTIFACT_BYTES,
  ARTIFACT_FILE_EXTENSIONS,
  validateWorkspaceRelativePath,
  validateArtifactDirPath,
  validateNestedArtifactDirPath,
  validateArtifactFilePath,
  isWithinArtifactRoots,
}

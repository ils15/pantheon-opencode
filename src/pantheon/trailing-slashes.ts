/**
 * Drop every trailing `/`. A loop instead of `/\/+$/`: that pattern takes
 * quadratic time on a long run of slashes that is not at the end.
 *
 * @module trailing-slashes
 */
export function stripTrailingSlashes(path: string): string {
  let end = path.length
  while (end > 0 && path[end - 1] === '/') end--
  return path.slice(0, end)
}

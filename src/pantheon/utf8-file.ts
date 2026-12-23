/**
 * Strict UTF-8 decoding for tools that write back what they read.
 *
 * `readFile(path, 'utf8')` replaces every invalid byte with U+FFFD, so saving
 * the result damages a Latin-1 or binary file, including the lines the edit
 * never touched.
 *
 * @module utf8-file
 */

/** Decode `bytes`, keeping a BOM, or return `undefined` when not valid UTF-8. */
export function decodeUtf8(bytes: Uint8Array): string | undefined {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return undefined
  }
}

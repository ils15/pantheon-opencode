import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join } from 'node:path'

async function executable(file: string): Promise<boolean> {
  try {
    await access(file, constants.X_OK)
    return (await stat(file)).isFile()
  } catch {
    return false
  }
}

// Never launch a process for discovery. Only tell a browser task the path
// of a known executable, never the search path or the rest of its environment.
export function createBrowserLocator(
  probe = executable,
  names = process.platform === 'win32'
    ? ['chrome.exe', 'msedge.exe']
    : ['chromium', 'google-chrome', 'chromium-browser', 'microsoft-edge'],
) {
  const cache = new Map<string, string>()
  const inFlight = new Map<string, Promise<string | undefined>>()
  const maxCachedEnvironments = 32
  const remember = (key: string, file: string): void => {
    cache.delete(key)
    cache.set(key, file)
    if (cache.size > maxCachedEnvironments) {
      const oldest = cache.keys().next().value
      if (oldest !== undefined) cache.delete(oldest)
    }
  }
  return async (
    objective: string,
    env: NodeJS.ProcessEnv = process.env,
  ): Promise<string | undefined> => {
    if (
      !/\b(browser|chromium|chrome|playwright|screenshot[s]?|navegador|visual qa|webgl)\b/i.test(
        objective,
      )
    )
      return
    const { CHROME_PATH: chromePath, PATH: searchPath } = env
    const key = JSON.stringify([chromePath, searchPath])
    const pending = inFlight.get(key)
    if (pending) return pending

    const lookup = (async (): Promise<string | undefined> => {
      const cached = cache.get(key)
      if (cached) {
        if (await probe(cached)) {
          // Refresh insertion order so the cache acts as a small LRU.
          remember(key, cached)
          return cached
        }
        if (cache.get(key) === cached) cache.delete(key)
      }

      const candidates = [
        chromePath,
        ...(searchPath ?? '')
          .split(delimiter)
          .filter(isAbsolute)
          .flatMap((dir) => names.map((name) => join(dir, name))),
      ]
      for (const file of candidates) {
        if (file && isAbsolute(file) && !/[\r\n]/.test(file) && (await probe(file))) {
          remember(key, file)
          return file
        }
      }
      return undefined
    })()
    inFlight.set(key, lookup)
    try {
      return await lookup
    } finally {
      if (inFlight.get(key) === lookup) inFlight.delete(key)
    }
  }
}
export const locateBrowser = createBrowserLocator()

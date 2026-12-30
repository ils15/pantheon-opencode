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
  let last: { key: string; file: string } | undefined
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
    const key = JSON.stringify([env.CHROME_PATH, env.PATH])
    if (last?.key === key && (await probe(last.file))) return last.file
    const candidates = [
      env.CHROME_PATH,
      ...(env.PATH ?? '')
        .split(delimiter)
        .filter(isAbsolute)
        .flatMap((dir) => names.map((name) => join(dir, name))),
    ]
    for (const file of candidates) {
      if (file && isAbsolute(file) && !/[\r\n]/.test(file) && (await probe(file))) {
        last = { key, file }
        return file
      }
    }
    return undefined
  }
}
export const locateBrowser = createBrowserLocator()

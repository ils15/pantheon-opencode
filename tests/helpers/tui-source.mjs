import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
const read = (dir, names) => names.map((name) => readFileSync(join(root, dir, name), 'utf8'))

/** The cockpit is one screen split across files: source pins read all of them. */
export const cockpitSource = () =>
  read('src/plugins/tui/src', [
    'cockpit.tsx',
    'cockpit-pages.tsx',
    'cockpit-diagnostics.tsx',
    'cockpit-ui.tsx',
    'cockpit-view-model.ts',
  ]).join('\n')

/** Same for the Desktop renderer. */
export const guiViewSource = () =>
  read('src/plugins/tui/gui', ['view.js', 'pages.js', 'helpers.js']).join('\n')

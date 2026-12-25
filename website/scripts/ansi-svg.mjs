/**
 * Turns the text of a terminal, colors included, into an SVG picture.
 *
 * The input is what `tmux capture-pane -e -p` prints. Lines and blocks are
 * drawn as shapes, so a frame has no gaps whatever font the reader has.
 */
const CELL = { width: 9.6, height: 20, font: 16 }
const BASE16 = [
  '#1c1c1c',
  '#e06c75',
  '#98c379',
  '#e5c07b',
  '#61afef',
  '#c678dd',
  '#56b6c2',
  '#c8ccd4',
  '#6b7280',
  '#ff7b86',
  '#b5e890',
  '#ffd68a',
  '#82c4ff',
  '#dd9bf0',
  '#7fd8e4',
  '#ffffff',
]

function indexed(n) {
  if (n < 16) return BASE16[n]
  if (n >= 232) {
    const level = 8 + (n - 232) * 10
    return rgb(level, level, level)
  }
  const step = (value) => (value === 0 ? 0 : 55 + value * 40)
  const rest = n - 16
  return rgb(step(Math.floor(rest / 36)), step(Math.floor(rest / 6) % 6), step(rest % 6))
}
const rgb = (...parts) =>
  `#${parts.map((part) => Number(part).toString(16).padStart(2, '0')).join('')}`

/** Applies one `ESC[...m` sequence to the current style. */
function applySgr(style, body) {
  const codes = body.split(/[;:]/).map(Number)
  for (let i = 0; i < codes.length; i++) {
    const code = codes[i]
    if (code === 0)
      Object.assign(style, {
        fg: undefined,
        bg: undefined,
        bold: false,
        dim: false,
        italic: false,
        underline: false,
        inverse: false,
      })
    else if (code === 1) style.bold = true
    else if (code === 2) style.dim = true
    else if (code === 3) style.italic = true
    else if (code === 4) style.underline = true
    else if (code === 7) style.inverse = true
    else if (code === 22) style.bold = style.dim = false
    else if (code === 23) style.italic = false
    else if (code === 24) style.underline = false
    else if (code === 27) style.inverse = false
    else if (code === 39) style.fg = undefined
    else if (code === 49) style.bg = undefined
    else if (code === 38 || code === 48) {
      const key = code === 38 ? 'fg' : 'bg'
      if (codes[i + 1] === 5) {
        style[key] = indexed(codes[i + 2])
        i += 2
      } else if (codes[i + 1] === 2) {
        style[key] = rgb(codes[i + 2], codes[i + 3], codes[i + 4])
        i += 4
      }
    } else if (code >= 30 && code <= 37) style.fg = BASE16[code - 30]
    else if (code >= 40 && code <= 47) style.bg = BASE16[code - 40]
    else if (code >= 90 && code <= 97) style.fg = BASE16[code - 82]
    else if (code >= 100 && code <= 107) style.bg = BASE16[code - 92]
  }
}

// A color sequence, another escape sequence, or one character.
const ESC = String.fromCharCode(27)
const TOKEN = new RegExp(`${ESC}\\[([\\d;:]*)m|${ESC}[()][A-Z0-9]|([^${ESC}])`, 'gu')

/** Rows of cells, each with its character and its style. */
export function parseAnsi(text) {
  const style = {}
  return text
    .replace(/\n+$/, '')
    .split('\n')
    .map((line) => {
      const row = []
      // biome-ignore lint/suspicious/noControlCharactersInRegex: terminal output
      for (const token of line.matchAll(
        /\x1b\[([\d;:]*)m|\x1b[()][A-Z0-9]|[\x0e\x0f]|([^\x1b])/gu,
      )) {
        if (token[1] !== undefined) applySgr(style, token[1] || '0')
        else if (token[2] !== undefined) row.push({ char: token[2], ...style })
      }
      return row
    })
}

// Each frame character as the arms it has: up, right, down, left.
const FRAMES = {
  '─': '0101',
  '━': '0202',
  '│': '1010',
  '┃': '2020',
  '┌': '0110',
  '╭': '0110',
  '┐': '0011',
  '╮': '0011',
  '└': '1100',
  '╰': '1100',
  '┘': '1001',
  '╯': '1001',
  '├': '1110',
  '┤': '1011',
  '┬': '0111',
  '┴': '1101',
  '┼': '1111',
  '╹': '2000',
  '╻': '0020',
  '╸': '0002',
  '╺': '0200',
}
// Each block as the part of the cell it fills: x, y, width, height, opacity.
const BLOCKS = {
  '█': [0, 0, 1, 1, 1],
  '▀': [0, 0, 1, 0.5, 1],
  '▄': [0, 0.5, 1, 0.5, 1],
  '▌': [0, 0, 0.5, 1, 1],
  '▐': [0.5, 0, 0.5, 1, 1],
  '░': [0, 0, 1, 1, 0.25],
  '▒': [0, 0, 1, 1, 0.5],
  '▓': [0, 0, 1, 1, 0.75],
}
const escapeXml = (text) =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
const n = (value) => Number(value.toFixed(2))

export function ansiToSvg(
  text,
  { title, columns, crop, background = '#0a0a0a', foreground = '#eeeeee' },
) {
  let rows = parseAnsi(text)
  if (crop) {
    const [left, top, across, down] = crop
    rows = rows.slice(top, top + down).map((row) => row.slice(left, left + across))
  }
  const { width: w, height: h, font } = CELL
  const pad = 14
  const fills = []
  const shapes = []
  const texts = []
  rows.forEach((row, y) => {
    const top = pad + y * h
    const look = (cell) => {
      const fg = cell.fg ?? foreground
      const bg = cell.bg ?? background
      return cell.inverse ? { fg: bg, bg: fg } : { fg, bg }
    }
    let x = 0
    while (x < row.length) {
      const { bg } = look(row[x])
      let end = x + 1
      while (end < row.length && look(row[end]).bg === bg) end++
      if (bg !== background) {
        fills.push(
          `<rect x="${n(pad + x * w)}" y="${top}" width="${n((end - x) * w)}" height="${h}" fill="${bg}"/>`,
        )
      }
      x = end
    }
    x = 0
    while (x < row.length) {
      const cell = row[x]
      const { fg } = look(cell)
      const left = pad + x * w
      const frame = FRAMES[cell.char]
      const block = BLOCKS[cell.char]
      if (frame) {
        const [up, right, down, side] = [...frame].map(Number)
        const cx = left + w / 2
        const cy = top + h / 2
        const arm = (size, d) =>
          size &&
          shapes.push(`<path d="${d}" stroke="${fg}" stroke-width="${size === 2 ? 3 : 1.2}"/>`)
        arm(up, `M${n(cx)} ${top}V${n(cy)}`)
        arm(down, `M${n(cx)} ${n(cy)}V${top + h}`)
        arm(side, `M${n(left)} ${n(cy)}H${n(cx)}`)
        arm(right, `M${n(cx)} ${n(cy)}H${n(left + w)}`)
        x++
      } else if (block) {
        let end = x + 1
        while (end < row.length && row[end].char === cell.char && look(row[end]).fg === fg) end++
        const [bx, by, bw, bh, opacity] = block
        const joined = bw === 1 ? (end - x) * w : bw * w
        for (let at = x; at < end; at = bw === 1 ? end : at + 1) {
          shapes.push(
            `<rect x="${n(pad + (at + bx) * w)}" y="${n(top + by * h)}" width="${n(joined)}" height="${n(bh * h)}" fill="${fg}"${opacity < 1 ? ` opacity="${opacity}"` : ''}/>`,
          )
        }
        x = end
      } else if (cell.char === ' ') x++
      else {
        const same = (other) =>
          other.char !== undefined &&
          !FRAMES[other.char] &&
          !BLOCKS[other.char] &&
          look(other).fg === fg &&
          other.bold === cell.bold &&
          other.dim === cell.dim &&
          other.italic === cell.italic &&
          other.underline === cell.underline
        let end = x + 1
        while (
          end < row.length &&
          same(row[end]) &&
          !(row[end].char === ' ' && row[end + 1]?.char === ' ')
        )
          end++
        const run = row
          .slice(x, end)
          .map((one) => one.char)
          .join('')
          .trimEnd()
        const extra = [
          cell.bold && ' font-weight="700"',
          cell.dim && ' opacity="0.6"',
          cell.italic && ' font-style="italic"',
          cell.underline && ' text-decoration="underline"',
        ]
          .filter(Boolean)
          .join('')
        texts.push(
          `<text x="${n(left)}" y="${n(top + h * 0.74)}" fill="${fg}" textLength="${n([...run].length * w)}" lengthAdjust="spacingAndGlyphs"${extra}>${escapeXml(run)}</text>`,
        )
        x = end
      }
    }
  })
  const across = crop?.[2] ?? columns ?? Math.max(...rows.map((row) => row.length))
  const size = [n(across * w + pad * 2), rows.length * h + pad * 2]
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${size[0]} ${size[1]}" width="${size[0]}" height="${size[1]}" role="img" aria-label="${escapeXml(title).replace(/"/g, '&quot;')}" font-family="ui-monospace, 'SF Mono', Menlo, Consolas, 'DejaVu Sans Mono', monospace" font-size="${font}" xml:space="preserve">
<rect width="100%" height="100%" rx="10" fill="${background}"/>
${[...fills, ...shapes, ...texts].join('\n')}
</svg>
`
}

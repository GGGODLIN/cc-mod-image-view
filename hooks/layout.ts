export type Size = { width: number; height: number }
export type Cells = { columns: number; rows: number }

const TILE_ROWS = 6
const MAX_COLUMNS = 32
const MIN_COLUMNS = 4
// A terminal cell is about twice as tall as it is wide.
const CELL_ASPECT = 2
// Used when the size is unknown (file over $.fs.read's 4 MiB cap, or no file).
const FALLBACK: Size = { width: 16, height: 10 }
// Each tile adds a border on every side and a label row under the picture.
const TILE_CHROME_ROWS = 3
const TILE_CHROME_COLUMNS = 2
const GAP = 1

const PNG_HEADER = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]

const validSize = (size: Size | null | undefined): Size => {
  if (
    size !== null &&
    size !== undefined &&
    Number.isFinite(size.width) &&
    Number.isFinite(size.height) &&
    size.width > 0 &&
    size.height > 0
  ) {
    return size
  }
  return FALLBACK
}

export function imageNumbers(draft: string): number[] {
  if (typeof draft !== 'string') return []
  const seen = new Set<number>()
  for (const match of draft.matchAll(/\[Image #(\d+)\]/g)) {
    const n = Number(match[1])
    if (Number.isSafeInteger(n) && n > 0) seen.add(n)
  }
  return [...seen]
}

export function pngSize(base64: string): Size | null {
  if (typeof base64 !== 'string') return null
  const cleaned = base64.replace(/\s+/gu, '')
  if (cleaned.length < 32) return null
  let decoded: string
  try {
    decoded = atob(cleaned.slice(0, 32))
  } catch {
    return null
  }
  const head = Uint8Array.from(decoded, char => char.charCodeAt(0))
  if (head.length < 24 || PNG_HEADER.some((byte, i) => head[i] !== byte)) return null
  const view = new DataView(head.buffer, head.byteOffset, head.byteLength)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  return width > 0 && height > 0 ? { width, height } : null
}

export function fitCells(size: Size | null, tileRows = TILE_ROWS): Cells {
  const { width, height } = validSize(size)
  const safeTileRows = Number.isFinite(tileRows) ? Math.max(1, Math.floor(tileRows)) : TILE_ROWS
  let rows = safeTileRows
  let columns = Math.round((rows * CELL_ASPECT * width) / height)
  if (columns > MAX_COLUMNS) {
    columns = MAX_COLUMNS
    rows = Math.max(1, Math.round((MAX_COLUMNS * height) / (CELL_ASPECT * width)))
  }
  return { columns: Math.max(MIN_COLUMNS, columns), rows: Math.min(rows, safeTileRows) }
}

export function fitBox(size: Size | null, maxColumns: number, maxRows: number): Cells {
  const { width, height } = validSize(size)
  const columnsCap = Number.isFinite(maxColumns) ? Math.max(1, Math.min(255, Math.floor(maxColumns))) : 1
  const rowsCap = Number.isFinite(maxRows) ? Math.max(1, Math.min(255, Math.floor(maxRows))) : 1
  const columns = Math.round((rowsCap * CELL_ASPECT * width) / height)
  if (columns <= columnsCap) return { columns: Math.max(1, columns), rows: rowsCap }
  return { columns: columnsCap, rows: Math.max(1, Math.min(rowsCap, Math.round((columnsCap * height) / (CELL_ASPECT * width)))) }
}

const rowWidth = (cells: readonly Cells[]): number =>
  cells.reduce((sum, c) => sum + c.columns + TILE_CHROME_COLUMNS, 0) + GAP * Math.max(0, cells.length - 1)

export function fitRow(sizes: readonly (Size | null)[], maxRows: number, bodyColumns: number): Cells[] {
  if (sizes.length === 0) return []
  const safeMaxRows = Number.isFinite(maxRows) ? Math.floor(maxRows) : TILE_ROWS + TILE_CHROME_ROWS
  const safeColumns = Number.isFinite(bodyColumns) ? Math.max(1, Math.floor(bodyColumns)) : MAX_COLUMNS + TILE_CHROME_COLUMNS
  const tallest = Math.max(1, Math.min(TILE_ROWS, safeMaxRows - TILE_CHROME_ROWS))
  for (let tileRows = tallest; tileRows > 1; tileRows--) {
    const cells = sizes.map(size => fitCells(size, tileRows))
    if (rowWidth(cells) <= safeColumns) return cells
  }
  const base = sizes.map(size => fitCells(size, 1))
  if (rowWidth(base) <= safeColumns) return base
  const chromeAndGaps = sizes.length * TILE_CHROME_COLUMNS + GAP * Math.max(0, sizes.length - 1)
  const available = Math.max(sizes.length, safeColumns - chromeAndGaps)
  const totalCols = base.reduce((sum, c) => sum + c.columns, 0)
  let remaining = available
  return base.map((cell, i) => {
    const slotsLeft = base.length - i
    const maxForThis = Math.max(1, remaining - (slotsLeft - 1))
    const scaled = Math.max(1, Math.min(cell.columns, Math.floor((cell.columns * available) / Math.max(1, totalCols))))
    const columns = Math.min(scaled, maxForThis)
    remaining = Math.max(0, remaining - columns)
    return { columns, rows: 1 }
  })
}

const ZERO_WIDTH = /^[\p{Mn}\p{Me}\p{Cf}\u0000-\u001f\u007f-\u009f]$/u
const WIDE =
  /^[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe10-\ufe19\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1faff}\u{20000}-\u{2fffd}\u{30000}-\u{3fffd}]$/u

export function cellWidth(text: string): number {
  if (typeof text !== 'string') return 0
  let width = 0
  for (const char of text) {
    if (ZERO_WIDTH.test(char)) continue
    width += WIDE.test(char) ? 2 : 1
  }
  return width
}

/** Where each button of a row starts: the terminal draws `[ label ]`, one cell apart. */
export function buttonOffsets(labels: readonly string[]): number[] {
  const offsets: number[] = []
  let at = 0
  for (const label of labels) {
    offsets.push(at)
    at += cellWidth(label) + 4 + GAP
  }
  return offsets
}

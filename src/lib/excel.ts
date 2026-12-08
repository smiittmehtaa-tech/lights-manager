// Reading vendor Excel files (any format) in the browser with SheetJS.
import * as XLSX from '@e965/xlsx'

export type Cell = string | number | boolean | Date | null
export type Grid = Cell[][]

export interface Workbook {
  sheetNames: string[]
  rows: (sheet: string) => Grid
}

export async function readWorkbook(file: File): Promise<Workbook> {
  const buf = await file.arrayBuffer()
  const wb = XLSX.read(buf, { cellDates: true, dense: true })
  return {
    sheetNames: wb.SheetNames,
    rows: (sheet) =>
      XLSX.utils.sheet_to_json<Cell[]>(wb.Sheets[sheet], { header: 1, raw: true, defval: null, blankrows: false }),
  }
}

export const cellText = (c: Cell | undefined): string => {
  if (c === null || c === undefined) return ''
  if (c instanceof Date) return c.toISOString().slice(0, 10)
  return String(c).replace(/\s+/g, ' ').trim()
}

/** The header row is usually the row (near the top) with the most text cells. */
export function detectHeaderRow(rows: Grid): number {
  let best = 0
  let bestScore = -1
  for (let i = 0; i < Math.min(rows.length, 20); i++) {
    const r = rows[i] ?? []
    const texts = r.filter((c) => typeof c === 'string' && c.trim() !== '' && !/^[\d.,\s₹¥$-]+$/.test(c)).length
    const filled = r.filter((c) => cellText(c) !== '').length
    const score = texts * 2 + filled * 0.1
    if (texts >= 2 && score > bestScore) {
      best = i
      bestScore = score
    }
  }
  return best
}

/** Column headers for a header row; empty headers get "Column B" style names. */
export function headersOf(rows: Grid, headerRow: number): string[] {
  const width = Math.max(...rows.slice(headerRow, headerRow + 50).map((r) => r?.length ?? 0), 0)
  const seen = new Map<string, number>()
  return Array.from({ length: width }, (_, i) => {
    let h = cellText(rows[headerRow]?.[i]) || `Column ${XLSX.utils.encode_col(i)}`
    const n = seen.get(h) ?? 0
    seen.set(h, n + 1)
    if (n) h = `${h} (${n + 1})`
    return h
  })
}

// ------------------------------------------------------------------ fields
export type FieldKey =
  | 'model_no'
  | 'name'
  | 'description'
  | 'category'
  | 'rmb_price'
  | 'quantity'
  | 'pcs_per_set'
  | 'photo_url'
  | 'landing'
  | 'wholesale'

export const FIELDS: { key: FieldKey; label: string; hint: string; words: string[]; not?: string[] }[] = [
  { key: 'model_no', label: 'Model number', hint: 'Required', words: ['model', 'item no', 'item code', 'art', 'code', 'sku', 'style', 'product no', '型号', '货号', '编号', '款号', 'no.', 'item'], not: ['name', 'desc', 'qty', 'price', 'pic', 'photo'] },
  { key: 'pcs_per_set', label: 'Pieces per set', hint: 'e.g. 24 for a 24-piece set', words: ['pcs/set', 'pcs per set', 'per set', 'set pcs', 'pc/set', '套'] },
  { key: 'landing', label: 'Landing price (₹)', hint: 'If the file already has it', words: ['landing', 'landed'] },
  { key: 'wholesale', label: 'Wholesale price (₹)', hint: 'If the file already has it', words: ['wholesale', 'dealer', 'w/s'] },
  { key: 'rmb_price', label: 'RMB price', hint: 'Vendor price in RMB', words: ['rmb', 'cny', 'unit price', 'price', '单价', '价格', 'fob', 'exw', '¥'], not: ['total', 'amount', '金额', '总'] },
  { key: 'quantity', label: 'Quantity', hint: 'How many', words: ['qty', 'quantity', 'q\'ty', '数量', 'total pcs', 'pcs', 'stock', 'pieces'], not: ['ctn', 'carton', 'per'] },
  { key: 'name', label: 'Product name', hint: '', words: ['name', 'product', 'item name', '品名', '名称', 'title'] },
  { key: 'description', label: 'Description / size', hint: '', words: ['description', 'desc', 'spec', 'size', '规格', '描述', '尺寸', 'dimension'] },
  { key: 'category', label: 'Category', hint: '', words: ['category', 'type', '类别', '分类'] },
  { key: 'photo_url', label: 'Photo link', hint: 'Web link to a picture', words: ['photo', 'image', 'picture', 'pic', 'img', '图片'] },
]
export const fieldLabel = (k: FieldKey) => FIELDS.find((f) => f.key === k)!.label

/** column index -> field (or null = don't import) */
export type Mapping = (FieldKey | null)[]

export function guessMapping(headers: string[]): Mapping {
  const map: Mapping = headers.map(() => null)
  const used = new Set<FieldKey>()
  // Each field tries its words in order of preference, across all columns.
  for (const f of FIELDS) {
    search: for (const w of f.words) {
      for (let i = 0; i < headers.length; i++) {
        if (map[i] || used.has(f.key)) continue
        const h = headers[i].toLowerCase()
        if (/^column [a-z]+$/.test(h)) continue
        if (f.not?.some((x) => h.includes(x))) continue
        if (h.includes(w)) {
          map[i] = f.key
          used.add(f.key)
          break search
        }
      }
    }
  }
  return map
}

/** Apply a saved mapping {field: headerText} to the current headers. */
export function applySaved(headers: string[], saved: Partial<Record<FieldKey, string>>): Mapping {
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()
  return headers.map((h) => {
    const hit = (Object.entries(saved) as [FieldKey, string][]).find(([, sh]) => norm(sh) === norm(h))
    return hit ? hit[0] : null
  })
}
export function toSaved(headers: string[], map: Mapping): Partial<Record<FieldKey, string>> {
  const out: Partial<Record<FieldKey, string>> = {}
  map.forEach((f, i) => f && (out[f] = headers[i]))
  return out
}

/** "1,234.50", "¥ 12", "₹1,00,000" → number. Empty → null. Text → NaN. */
export function toNumber(c: Cell | undefined): number | null {
  if (c === null || c === undefined || c === '') return null
  if (typeof c === 'number') return c
  if (typeof c === 'boolean' || c instanceof Date) return NaN
  const s = c.replace(/[₹¥$,\s]|rmb|rs\.?|cny/gi, '')
  if (s === '' || s === '-') return null
  const n = Number(s)
  return Number.isFinite(n) ? n : NaN
}

export const normalizeModel = (s: string) => s.replace(/[\s\-_./\\]+/g, '').toUpperCase()

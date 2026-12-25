import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Boxes,
  Check,
  CheckCircle2,
  FileSpreadsheet,
  PackageCheck,
  Ship,
  Upload,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useToast } from '../components/Toast'
import { Alert, Badge, Button, Card, Field, IconButton, Input, Select, Spinner, cx } from '../components/ui'
import { errorText, fetchLocations, type Location } from '../lib/data'
import {
  FIELDS,
  applySaved,
  cellText,
  detectHeaderRow,
  guessMapping,
  headersOf,
  normalizeModel,
  readWorkbook,
  toNumber,
  toSaved,
  type FieldKey,
  type Grid,
  type Mapping,
} from '../lib/excel'
import { formatDate, formatINR, formatNumber, plural, todayISO } from '../lib/format'
import { supabase } from '../lib/supabase'

type Kind = 'opening' | 'received' | 'incoming'

const KINDS: { key: Kind; icon: typeof Boxes; title: string; text: string }[] = [
  { key: 'opening', icon: Boxes, title: 'Current stock', text: 'Items already in a shop or godown — e.g. Mahavir’s stock today.' },
  { key: 'received', icon: PackageCheck, title: 'Goods arrived', text: 'A shipment that has reached the godown or shop.' },
  { key: 'incoming', icon: Ship, title: 'Goods on the way', text: 'Ordered, not arrived yet. Becomes stock when you mark it arrived.' },
]

interface Built {
  row: number
  model_no: string
  name: string | null
  description: string | null
  category: string | null
  photo_url: string | null
  rmb_price: number | null
  qty_pieces: number
  landing_per_piece: number | null
  wholesale_per_piece: number | null
  wholesale_pct: number | null
  extra: Record<string, string>
}
interface BuildResult {
  ok: Built[]
  errors: { row: number; model: string; message: string }[]
  combined: number
}

/** One sheet of one Excel file. Every part is saved as its own upload. */
interface Part {
  id: string
  fileName: string
  sheet: string
  sheetCount: number
  grid: Grid
  headerRow: number
  mapping: Mapping
  usedSaved: boolean
  /** columns checked by the person, or the same layout as one that was */
  ready: boolean
  use: boolean
  rate: string
  pct: string
  before: string | null // date this file was uploaded earlier
  saved: { batch_id: string; new_products: number; lots_created: number } | null
  error: string | null
}
const numOf = (v: string) => (v.trim() ? Number(v) : null)
const partHeaders = (p: Part) => (p.grid.length ? headersOf(p.grid, p.headerRow) : [])
const partName = (p: Part) => p.fileName.replace(/\.(xlsx|xlsm|xls|csv)$/i, '') + (p.sheetCount > 1 ? ` · ${p.sheet}` : '')

const round2 = (n: number) => Math.round(n * 100) / 100
const LOCAL_KEY = 'fl-import-maps'

type SavedMap = Partial<Record<FieldKey, string>>
// Column choices are remembered in this browser, by the file's column names
// (so each supplier's layout is recognised again), plus the last one used.
const signature = (headers: string[]) => headers.map((h) => h.trim().toLowerCase()).join('|')
function loadMaps(): { last?: SavedMap; by?: Record<string, SavedMap> } {
  try {
    const v = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? 'null')
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

/** Column choices for a sheet: remembered ones for this layout, else a guess. */
function mapColumns(p: Part): Pick<Part, 'mapping' | 'usedSaved' | 'ready'> {
    const headers = partHeaders(p)
    const dataRows = p.grid.slice(p.headerRow + 1)
    const maps = loadMaps()
    const exact = maps.by?.[signature(headers)]
    for (const saved of [exact, maps.last]) {
      if (!saved) continue
      const m = applySaved(headers, saved).map((f) => (f === 'pcs_per_set' ? null : f))
      if (m.includes('model_no')) return { mapping: m, usedSaved: true, ready: saved === exact }
    }
    const g = guessMapping(headers).map((f) => (f === 'pcs_per_set' ? null : f))
    // an empty column (e.g. pictures pasted in Excel) holds no data: don't guess it
    g.forEach((f, i) => {
      if (f && dataRows.slice(0, 50).every((r) => cellText(r?.[i]) === '')) g[i] = null
    })
    // many vendors put the product name under "Description"
    if (!g.includes('name') && g.includes('description')) g[g.indexOf('description')] = 'name'
    return { mapping: g, usedSaved: false, ready: false }
  }

/** Turns a sheet into items, using its column choices, landed rate and %. */
function buildRows(p: Part, combineDupes: boolean): BuildResult {
    const { mapping, headerRow } = p
    const headers = partHeaders(p)
    const dataRows = p.grid.slice(headerRow + 1)
    const rateNum = numOf(p.rate)
    const pctNum = numOf(p.pct)
    const col = (k: FieldKey) => mapping.indexOf(k)
    const c = Object.fromEntries(FIELDS.map((f) => [f.key, col(f.key)])) as Record<FieldKey, number>
    const out: Built[] = []
    const errors: BuildResult['errors'] = []
    const byKey = new Map<string, Built>()
    let combined = 0
    if (c.model_no < 0) return { ok: [], errors: [], combined: 0 }

    dataRows.forEach((r, idx) => {
      const rowNo = headerRow + idx + 2 // Excel row number
      if (!r || r.every((x) => cellText(x) === '')) return
      const model = cellText(r[c.model_no])
      const txt = (k: FieldKey) => (c[k] >= 0 ? cellText(r[c[k]]) || null : null)
      const num = (k: FieldKey) => (c[k] >= 0 ? toNumber(r[c[k]]) : null)
      if (!model) {
        // rows with no model and no numbers are just notes/totals: skip quietly
        const hasOther = r.some((x, i) => i !== c.model_no && cellText(x) !== '')
        if (hasOther && (num('quantity') !== null || num('rmb_price') !== null)) {
          errors.push({ row: rowNo, model: '', message: 'No model number' })
        }
        return
      }
      const qtyRaw = num('quantity')
      const rmbRaw = num('rmb_price')
      const landRaw = num('landing')
      const whlRaw = num('wholesale')
      const bad = (
        [
          ['Quantity', qtyRaw],
          ['RMB price', rmbRaw],
          ['Landing price', landRaw],
          ['Wholesale price', whlRaw],
        ] as [string, number | null][]
      ).find(([, v]) => v !== null && (Number.isNaN(v) || v < 0))
      if (bad) {
        errors.push({ row: rowNo, model, message: `${bad[0]} is not a valid number` })
        return
      }
      // every item is simply counted as 1 item (chandelier, set or anything else)
      let landing = landRaw
      if (landing === null && rmbRaw !== null && rateNum) landing = rmbRaw * rateNum
      let wholesale = whlRaw
      if (wholesale === null && landing !== null && pctNum !== null) wholesale = landing * (1 + pctNum / 100)
      const qty = qtyRaw === null ? 0 : Math.round(qtyRaw)

      const extra: Record<string, string> = {}
      headers.forEach((h, i) => {
        if (!mapping[i] && cellText(r[i])) extra[h] = cellText(r[i])
      })
      const item: Built = {
        row: rowNo,
        model_no: model,
        name: txt('name'),
        description: txt('description'),
        category: txt('category'),
        photo_url: txt('photo_url'),
        rmb_price: rmbRaw,
        qty_pieces: qty,
        landing_per_piece: landing === null ? null : round2(landing),
        wholesale_per_piece: wholesale === null ? null : round2(wholesale),
        wholesale_pct: whlRaw === null && pctNum !== null ? pctNum : null,
        extra,
      }
      const key = normalizeModel(model)
      const prev = byKey.get(key)
      if (prev) {
        if (combineDupes) {
          prev.qty_pieces += item.qty_pieces
          combined++
        } else errors.push({ row: rowNo, model, message: `Same model as row ${prev.row}` })
        return
      }
      byKey.set(key, item)
      out.push(item)
    })
    return { ok: out, errors, combined }
}

function Stepper({ step }: { step: number }) {
  const names = ['Type', 'Details', 'File', 'Columns', 'Check']
  return (
    <ol className="mb-6 flex items-center gap-1.5 sm:gap-2">
      {names.map((n, i) => (
        <li key={n} className="flex flex-1 flex-col gap-1.5">
          <span className={cx('h-1.5 rounded-full', i < step ? 'bg-brand-500' : i === step ? 'bg-brand-500/60' : 'bg-white/10')} />
          <span className={cx('hidden text-xs sm:block', i === step ? 'text-zinc-100' : 'text-zinc-500')}>
            {i + 1}. {n}
          </span>
        </li>
      ))}
    </ol>
  )
}

export default function ImportPage() {
  const toast = useToast()
  const navigate = useNavigate()
  const [step, setStep] = useState(0)

  // step 1
  const [kind, setKind] = useState<Kind | null>(null)
  // step 2
  const [locations, setLocations] = useState<Location[]>([])
  const [locationId, setLocationId] = useState('')
  const [batchDate, setBatchDate] = useState(todayISO())
  const [expected, setExpected] = useState('')
  const [rate, setRate] = useState('')
  const [pct, setPct] = useState('')
  const [notes, setNotes] = useState('')
  // step 3
  const [parts, setParts] = useState<Part[]>([])
  const [reading, setReading] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  // step 4: the sheet whose columns are being checked
  const [at, setAt] = useState(0)
  // step 5
  const [combineDupes, setCombineDupes] = useState(true)
  const [existing, setExisting] = useState<Set<string> | null>(null)
  const [openPart, setOpenPart] = useState<string | null>(null)
  const [saving, setSaving] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetchLocations(true).then(setLocations)
  }, [])

  const isOpening = kind === 'opening'
  const rateNum = numOf(rate)
  const pctNum = numOf(pct)
  const used = useMemo(() => parts.filter((p) => p.use), [parts])
  const cur = used[Math.min(at, used.length - 1)] as Part | undefined
  const headers = useMemo(() => (cur ? partHeaders(cur) : []), [cur])
  const dataRows = useMemo(() => (cur ? cur.grid.slice(cur.headerRow + 1) : []), [cur])
  const mapping = cur?.mapping ?? []
  const change = (id: string, patch: Partial<Part>) => setParts((ps) => ps.map((p) => (p.id === id ? { ...p, ...patch } : p)))

  // ------------------------------------------------------------ file reading
  async function onFiles(files: File[]) {
    if (!files.length) return
    setError(null)
    setReading(true)
    const added: Part[] = []
    const bad: string[] = []
    for (const f of files) {
      try {
        const book = await readWorkbook(f)
        for (const sheet of book.sheetNames) {
          const grid = book.rows(sheet)
          if (grid.length < 2) continue // empty sheet
          const p: Part = {
            id: `${f.name}|${f.size}|${sheet}`, fileName: f.name, sheet, sheetCount: book.sheetNames.length, grid, headerRow: detectHeaderRow(grid),
            mapping: [], usedSaved: false, ready: false, use: true, rate, pct, before: null, saved: null, error: null,
          }
          Object.assign(p, mapColumns(p))
          p.use = p.mapping.includes('model_no') || book.sheetNames.length === 1
          added.push(p)
        }
      } catch {
        bad.push(f.name)
      }
    }
    const names = [...new Set(added.map((p) => p.fileName))]
    if (names.length) {
      const { data } = await supabase!.from('import_batches').select('file_name, sheet_name, created_at').in('file_name', names)
      for (const p of added) {
        const hit = (data as { file_name: string; sheet_name: string | null; created_at: string }[] | null)?.find((d) => d.file_name === p.fileName && (d.sheet_name ?? p.sheet) === p.sheet)
        if (hit) p.before = hit.created_at.slice(0, 10)
      }
    }
    setParts((ps) => [...ps.filter((p) => !added.some((x) => x.id === p.id)), ...added])
    if (bad.length) setError(`Could not read ${bad.join(', ')}. Is it an Excel file (.xlsx, .xls or .csv)?`)
    else if (!added.length) setError('There is nothing in this file.')
    setReading(false)
  }

  // Go to the next sheet whose columns nobody has checked yet, else to the last step.
  function nextColumns(ps: Part[]) {
    const list = ps.filter((p) => p.use)
    const i = list.findIndex((p) => !p.ready)
    if (i < 0) return setStep(4)
    setAt(i)
    setStep(3)
    window.scrollTo(0, 0)
  }
  function confirmColumns() {
    const sig = signature(headers)
    const saved = toSaved(headers, mapping)
    // other sheets with the same headings get the same choices
    const ps = parts.map((p) => {
      if (p.id === cur!.id) return { ...p, ready: true }
      if (p.ready || !p.use || signature(partHeaders(p)) !== sig) return p
      return { ...p, mapping: applySaved(partHeaders(p), saved), usedSaved: true, ready: true }
    })
    setParts(ps)
    nextColumns(ps)
  }

  function setColumn(i: number, f: FieldKey | null) {
    change(cur!.id, { mapping: mapping.map((x, j) => (j === i ? f : f && x === f ? null : x)) })
  }

  const results = useMemo(() => (step === 4 ? used.map((p) => ({ part: p, built: buildRows(p, combineDupes) })) : []), [step, used, combineDupes])
  const allModels = useMemo(() => [...new Set(results.flatMap((x) => x.built.ok.map((b) => b.model_no)))], [results])
  const modelsKey = allModels.join('|')

  // Which models already exist? (for the summary)
  useEffect(() => {
    if (!modelsKey) return
    let alive = true
    setExisting(null)
    supabase!.rpc('existing_models', { p_models: allModels }).then(({ data }) => {
      if (alive) setExisting(new Set(((data as { input_model: string }[]) ?? []).map((d) => normalizeModel(d.input_model))))
    })
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelsKey])

  // ------------------------------------------------------------ save
  async function save() {
    const bad = results.find(({ part: p }) => (p.rate.trim() && !(Number(p.rate) > 0)) || (p.pct.trim() && !(Number(p.pct) >= 0)))
    if (bad) return setError(`${partName(bad.part)}: landed rate and wholesale % must be numbers.`)
    setError(null)
    let failed = 0
    // one after the other; a sheet that is already saved is never sent twice
    for (const { part: p, built } of results) {
      if (p.saved || !built.ok.length) continue
      setSaving(p.id)
      const hs = partHeaders(p)
      const map = toSaved(hs, p.mapping)
      const maps = loadMaps()
      localStorage.setItem(LOCAL_KEY, JSON.stringify({ last: map, by: { ...maps.by, [signature(hs)]: map } }))
      try {
        const { data, error } = await supabase!.rpc('import_file', {
          p_kind: isOpening ? 'opening' : 'purchase',
          p_status: kind === 'incoming' ? 'incoming' : 'received',
          p_vendor_id: null,
          p_location_id: locationId || null,
          p_batch_date: batchDate || null,
          p_expected_date: expected || null,
          p_landed_rate: numOf(p.rate),
          p_wholesale_pct: numOf(p.pct),
          p_file_name: p.fileName,
          p_sheet_name: p.sheet,
          p_notes: notes,
          p_rows: built.ok.map(({ row, extra, ...b }) => ({ ...b, pcs_per_set: 1, price_basis: 'piece', source_row: row, extra: Object.keys(extra).length ? extra : null })),
        })
        if (error) throw error
        change(p.id, { saved: data, error: null })
      } catch (e) {
        failed++
        change(p.id, { error: errorText(e) })
      }
    }
    setSaving(null)
    if (failed) return setError(`${failed} sheet${failed === 1 ? ' was' : 's were'} not saved. The others are safe. Tap Save to try again.`)
    toast.success('Upload saved')
    setDone(true)
  }

  function restart() {
    setStep(0)
    setKind(null)
    setParts([])
    setAt(0)
    setDone(false)
    setError(null)
    setNotes('')
  }

  // ------------------------------------------------------------ validation per step
  const detailsError =
    kind !== 'incoming' && !locationId
      ? 'Choose where the goods are.'
      : rate.trim() && !(Number(rate) > 0)
          ? 'Landed rate must be a number like 14.'
          : pct.trim() && !(Number(pct) >= 0)
            ? 'Wholesale % must be a number like 30.'
            : null
  const hasModel = mapping.includes('model_no')
  const usedMax = Math.max(used.length, 1)
  const toSave = results.filter((x) => !x.part.saved && x.built.ok.length)
  const itemCount = toSave.reduce((n, x) => n + x.built.ok.length, 0)

  // ------------------------------------------------------------ screens
  if (done) {
    const ok = used.filter((p) => p.saved)
    return (
      <div className="animate-fade-up mx-auto max-w-xl">
        <Card className="p-6 text-center sm:p-8">
          <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-400" />
          <h1 className="mt-4 text-2xl font-semibold">{ok.length === 1 ? 'Upload saved' : `${ok.length} sheets saved`}</h1>
          <p className="mt-1 text-zinc-400">{formatNumber(ok.reduce((n, p) => n + p.saved!.lots_created, 0))} items · {formatNumber(ok.reduce((n, p) => n + p.saved!.new_products, 0))} new</p>
          <ul className="mt-6 space-y-2 text-left">
            {ok.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-3 rounded-2xl bg-white/[0.05] p-3 pl-4">
                <span className="min-w-40 flex-1">
                  <span className="block font-medium break-words">{partName(p)}</span>
                  <span className="text-sm text-zinc-400">{plural(p.saved!.lots_created, 'item')}</span>
                </span>
                <Button onClick={() => navigate(`/shipments/${p.saved!.batch_id}`)}>Check / fill prices</Button>
              </li>
            ))}
          </ul>
          <Button variant="secondary" className="mt-6 w-full" onClick={restart}>Upload more</Button>
        </Card>
      </div>
    )
  }

  return (
    <div className="animate-fade-up mx-auto max-w-4xl">
      <div className="mb-5 flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">Upload Excel</h1>
        <Link to="/shipments" className="text-sm text-zinc-400 hover:text-white">Past uploads →</Link>
      </div>
      <Stepper step={step} />

      {/* STEP 1 — what kind of file */}
      {step === 0 && (
        <div>
          <h2 className="mb-4 text-lg font-medium">What is in this Excel?</h2>
          <Link to="/count" className="mb-4 flex items-center justify-between rounded-2xl bg-white/[0.04] px-4 py-3 text-sm ring-1 ring-white/[0.07] hover:bg-white/[0.07]">
            <span>No Excel for the stock in your shop? <b className="text-zinc-100">Count it here</b></span>
            <ArrowRight className="h-4 w-4 text-brand-400" />
          </Link>
          <div className="grid gap-3 sm:grid-cols-3">
            {KINDS.map((k) => {
              const Icon = k.icon
              return (
                <button
                  key={k.key}
                  onClick={() => {
                    setKind(k.key)
                    setStep(1)
                  }}
                  className={cx(
                    'flex flex-col items-start rounded-3xl p-5 text-left ring-1 transition-all hover:ring-brand-500/60 active:scale-[0.98]',
                    kind === k.key ? 'bg-brand-500/10 ring-brand-500' : 'bg-zinc-900/80 ring-white/[0.07]',
                  )}
                >
                  <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-500/15 text-brand-400">
                    <Icon className="h-6 w-6" />
                  </span>
                  <span className="mt-4 text-lg font-semibold">{k.title}</span>
                  <span className="mt-1 text-sm text-zinc-400">{k.text}</span>
                </button>
              )
            })}
          </div>
        </div>
      )}

      {/* STEP 2 — details */}
      {step === 1 && (
        <Card className="space-y-5 p-5 sm:p-6">
          <h2 className="text-lg font-medium">{KINDS.find((k) => k.key === kind)?.title}: details</h2>
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label={kind === 'incoming' ? 'Will arrive at (optional)' : 'Where are the goods?'}>
              <Select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                <option value="">{kind === 'incoming' ? 'Decide when it arrives' : 'Choose shop or godown…'}</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </Select>
            </Field>
            <Field label={kind === 'opening' ? 'Stock date' : kind === 'incoming' ? 'Order / invoice date' : 'Arrival date'}>
              <Input type="date" value={batchDate} onChange={(e) => setBatchDate(e.target.value)} max={todayISO()} />
            </Field>
            {kind === 'incoming' && (
              <Field label="Expected arrival (optional)">
                <Input type="date" value={expected} onChange={(e) => setExpected(e.target.value)} />
              </Field>
            )}
          </div>

          <div className="rounded-2xl bg-white/[0.03] p-4 ring-1 ring-white/[0.06]">
            <p className="font-medium">Automatic prices <span className="font-normal text-zinc-400">(optional)</span></p>
            <p className="mt-1 text-sm text-zinc-400">
              Landing = RMB price × landed rate. Wholesale = landing + %. With several files, you can give each its own rate before saving.
            </p>
            <div className="mt-4 grid grid-cols-2 gap-4">
              <Field label="Landed rate (₹ per 1 RMB)">
                <Input type="number" inputMode="decimal" step="0.01" placeholder="e.g. 14" value={rate} onChange={(e) => setRate(e.target.value)} />
              </Field>
              <Field label="Wholesale % above landing">
                <Input type="number" inputMode="decimal" step="0.1" placeholder="e.g. 30" value={pct} onChange={(e) => setPct(e.target.value)} />
              </Field>
            </div>
            {rateNum && rateNum > 0 && (
              <p className="mt-3 text-sm text-zinc-300">
                Example: ¥100 → landing <b>{formatINR(100 * rateNum, true)}</b>
                {pctNum !== null && pctNum >= 0 && (
                  <> → wholesale <b>{formatINR(100 * rateNum * (1 + pctNum / 100), true)}</b></>
                )}
              </p>
            )}
          </div>
          <Field label="Notes (optional)">
            <Input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Container 12, invoice FS-2291" />
          </Field>
          {detailsError && <p className="text-sm text-amber-300">{detailsError}</p>}
          <div className="flex justify-between">
            <Button variant="secondary" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => setStep(0)}>Back</Button>
            <Button
              disabled={!!detailsError}
              onClick={() => {
                // coming back here to change the rate also changes files already added
                setParts((ps) => ps.map((p) => ({ ...p, rate: rate || p.rate, pct: pct || p.pct })))
                setStep(2)
              }}
            >
              Next <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </Card>
      )}

      {/* STEP 3 — files */}
      {step === 2 && (
        <Card className="space-y-5 p-5 sm:p-6">
          <h2 className="text-lg font-medium">Choose the Excel files</h2>
          <button
            onClick={() => fileInput.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              onFiles([...e.dataTransfer.files])
            }}
            className={cx('flex w-full flex-col items-center justify-center rounded-3xl border-2 border-dashed border-white/15 px-6 text-center transition-colors hover:border-brand-500/60 hover:bg-brand-500/5', parts.length ? 'py-6' : 'py-12')}
          >
            {reading ? <Spinner className="h-8 w-8" /> : (
              <>
                <Upload className="h-9 w-9 text-zinc-500" />
                <p className="mt-3 text-lg font-medium">{parts.length ? 'Add more files' : 'Tap to choose files'}</p>
                <p className="text-sm text-zinc-400">You can pick several Excel files at once</p>
              </>
            )}
          </button>
          <input
            ref={fileInput}
            type="file"
            multiple
            accept=".xlsx,.xls,.xlsm,.csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            onChange={(e) => {
              const fs = [...(e.target.files ?? [])]
              e.target.value = ''
              onFiles(fs)
            }}
          />

          {parts.length > 0 && (
            <div>
              <p className="mb-2 text-sm text-zinc-400">Untick any sheet you don’t want.</p>
              <ul className="divide-y divide-white/[0.06] rounded-2xl ring-1 ring-white/[0.08]">
                {parts.map((p) => (
                  <li key={p.id} className="flex items-center">
                    <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-3.5 pl-4">
                      <input type="checkbox" checked={p.use} onChange={() => change(p.id, { use: !p.use })} className="h-6 w-6 shrink-0 accent-[#ed1c24]" />
                      <FileSpreadsheet className="hidden h-6 w-6 shrink-0 text-emerald-400 sm:block" />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium break-words">{partName(p)}</span>
                        <span className="block text-sm text-zinc-400">{plural(p.grid.length - p.headerRow - 1, 'row')}</span>
                        {p.before && <span className="block text-sm text-amber-300">Already uploaded on {formatDate(p.before)}. Uploading again adds its stock twice.</span>}
                      </span>
                    </label>
                    <IconButton label={`Remove ${partName(p)}`} className="mx-2 h-11 w-11" onClick={() => setParts((ps) => ps.filter((x) => x.id !== p.id))}><X className="h-5 w-5" /></IconButton>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {error && <Alert>{error}</Alert>}
          <div className="flex justify-between">
            <Button variant="secondary" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => setStep(1)}>Back</Button>
            <Button
              disabled={!used.length || reading}
              onClick={() => {
                setError(null)
                // a single sheet is always shown, so its columns can be checked
                const ps = used.length === 1 ? parts.map((p) => ({ ...p, ready: false })) : parts
                setParts(ps)
                nextColumns(ps)
              }}
            >
              Next <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </Card>
      )}

      {/* STEP 4 — match columns */}
      {step === 3 && cur && (
        <Card className="space-y-5 p-5 sm:p-6">
          <div>
            {used.length > 1 && <p className="mb-1 font-medium break-words text-brand-400">Sheet {Math.min(at, used.length - 1) + 1} of {usedMax}: {partName(cur)}</p>}
            <h2 className="text-lg font-medium">Which column is which?</h2>
            <p className="mt-1 text-sm text-zinc-400">
              {cur.usedSaved ? 'We used your choices from last time. ' : 'We made a first guess. '}
              Change any that are wrong. Columns set to “Don’t import” are kept as notes.
            </p>
          </div>

          <Field label="Heading row (column names)" hint="We found it automatically. Change it if the names below look wrong.">
            <Select
              value={cur.headerRow}
              onChange={(e) => {
                const p = { ...cur, headerRow: Number(e.target.value) }
                change(cur.id, { headerRow: p.headerRow, ...mapColumns(p), ready: false })
              }}
            >
              {cur.grid.slice(0, 30).map((row, i) => (
                <option key={i} value={i}>
                  Row {i + 1}: {(row ?? []).map(cellText).filter(Boolean).slice(0, 4).join(' | ').slice(0, 60) || '(empty)'}
                </option>
              ))}
            </Select>
          </Field>

          <div className="divide-y divide-white/[0.06] rounded-2xl ring-1 ring-white/[0.07]">
            {headers.map((h, i) => {
              const samples = dataRows.slice(0, 3).map((r) => cellText(r?.[i])).filter(Boolean)
              return (
                <div key={h} className="grid items-center gap-2 p-3 sm:grid-cols-[1fr_15rem] sm:gap-4 sm:px-4">
                  <div className="min-w-0">
                    <p className="truncate font-medium">{h}</p>
                    <p className="truncate text-xs text-zinc-500">{samples.join('  ·  ') || '(empty)'}</p>
                  </div>
                  <Select
                    value={mapping[i] ?? ''}
                    onChange={(e) => setColumn(i, (e.target.value || null) as FieldKey | null)}
                    className={mapping[i] ? 'ring-brand-500/50' : ''}
                  >
                    <option value="">Don’t import</option>
                    {FIELDS.filter((f) => f.key !== 'pcs_per_set').map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.label}
                        {mapping.includes(f.key) && mapping[i] !== f.key ? ' (used)' : ''}
                      </option>
                    ))}
                  </Select>
                </div>
              )
            })}
          </div>

          {!hasModel && <Alert tone="amber">Please choose which column is the <b>Model number</b>.</Alert>}
          <div className="flex justify-between">
            <Button variant="secondary" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => setStep(2)}>Back</Button>
            <Button disabled={!hasModel} onClick={confirmColumns}>
              Next <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </Card>
      )}

      {/* STEP 5 — check & save */}
      {step === 4 && (
        <div className="space-y-4">
          {results.map(({ part: p, built }) => {
            const fresh = existing ? built.ok.filter((b) => !existing.has(normalizeModel(b.model_no))).length : null
            const pieces = built.ok.reduce((n, b) => n + b.qty_pieces, 0)
            const open = used.length === 1 || openPart === p.id
            return (
              <Card key={p.id}>
                <div className="p-4 sm:p-5">
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="text-lg font-semibold break-words">{partName(p)}</h2>
                    {p.saved ? <Badge tone="green">Saved</Badge> : saving === p.id ? <Spinner /> : null}
                  </div>
                  <p className="tabular mt-1 text-zinc-300">
                    <b className="text-white">{plural(built.ok.length, 'item')}</b> · <b className="text-white">{plural(pieces, 'piece')}</b>
                    {fresh !== null && ` · ${formatNumber(fresh)} new`}
                    {built.combined > 0 && ` · ${built.combined} repeated rows added together`}
                  </p>
                  {!p.mapping.includes('quantity') && <p className="mt-1 text-sm text-amber-300">No quantity column chosen, so stock will be 0.</p>}
                  {p.before && !p.saved && <p className="mt-1 text-sm text-amber-300">Already uploaded on {formatDate(p.before)}. Saving again adds its stock twice.</p>}
                  {p.error && <div className="mt-3"><Alert>{p.error}</Alert></div>}
                  {!p.saved && (
                    <div className="mt-4 grid grid-cols-2 gap-4 sm:max-w-md">
                      <Field label="Landed rate (₹ per RMB)"><Input type="number" inputMode="decimal" step="0.01" placeholder="e.g. 14" value={p.rate} onChange={(e) => change(p.id, { rate: e.target.value })} /></Field>
                      <Field label="Wholesale %"><Input type="number" inputMode="decimal" step="0.1" placeholder="optional" value={p.pct} onChange={(e) => change(p.id, { pct: e.target.value })} /></Field>
                    </div>
                  )}
                  <div className="mt-3 flex flex-wrap gap-2">
                    {used.length > 1 && <Button variant="secondary" onClick={() => setOpenPart(open ? null : p.id)}>{open ? 'Hide items' : 'Show items'}</Button>}
                    {!p.saved && <Button variant="ghost" onClick={() => { setAt(used.indexOf(p)); setStep(3) }}>Change columns</Button>}
                  </div>
                  {built.errors.length > 0 && (
                    <details className="mt-3 text-sm">
                      <summary className="cursor-pointer font-medium text-amber-300"><AlertTriangle className="mr-1 inline h-4 w-4" />{built.errors.length} row{built.errors.length === 1 ? '' : 's'} will be skipped</summary>
                      <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto">
                        {built.errors.map((e, i) => (
                          <li key={i} className="text-zinc-300">Row {e.row}{e.model && <> · <b>{e.model}</b></>}: <span className="text-zinc-400">{e.message}</span></li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
                {open && (
                  <div className="overflow-x-auto border-t border-white/[0.06]">
                    <table className="min-w-full text-sm">
                      <thead className="text-left text-zinc-500">
                        <tr>
                          <th className="px-4 py-2 font-medium">Model</th>
                          <th className="px-3 py-2 text-right font-medium">Qty</th>
                          <th className="px-3 py-2 text-right font-medium">RMB</th>
                          <th className="px-3 py-2 text-right font-medium">Landing</th>
                          <th className="px-3 py-2 text-right font-medium">Wholesale</th>
                          <th className="px-4 py-2 font-medium">Name</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.05]">
                        {built.ok.slice(0, 50).map((b) => (
                          <tr key={b.row}>
                            <td className="whitespace-nowrap px-4 py-2 font-medium">{b.model_no}</td>
                            <td className="tabular px-3 py-2 text-right">{formatNumber(b.qty_pieces)}</td>
                            <td className="tabular px-3 py-2 text-right text-zinc-400">{b.rmb_price ?? '—'}</td>
                            <td className="tabular px-3 py-2 text-right">{formatINR(b.landing_per_piece)}</td>
                            <td className="tabular px-3 py-2 text-right">{formatINR(b.wholesale_per_piece)}</td>
                            <td className="max-w-56 truncate px-4 py-2 text-zinc-400">{b.name ?? '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    {built.ok.length > 50 && <p className="px-4 py-2 text-sm text-zinc-500">First 50 of {formatNumber(built.ok.length)}</p>}
                  </div>
                )}
              </Card>
            )
          })}

          <label className="flex items-center gap-3 px-1">
            <input type="checkbox" checked={combineDupes} onChange={(e) => setCombineDupes(e.target.checked)} className="h-6 w-6 shrink-0 accent-[#ed1c24]" />
            If a model is twice in one sheet, add the quantities together
          </label>
          {error && <Alert>{error}</Alert>}
          <div className="flex justify-between gap-3">
            <Button variant="secondary" size="lg" icon={<ArrowLeft className="h-4 w-4" />} disabled={!!saving || used.some((p) => p.saved)} onClick={() => setStep(2)}>Back</Button>
            <Button size="lg" loading={!!saving} disabled={!itemCount} icon={<Check className="h-5 w-5" />} onClick={save}>
              Save {plural(itemCount, 'item')}{toSave.length > 1 ? ` (${toSave.length} sheets)` : ''}
            </Button>
          </div>
        </div>
      )}
    </div>
  )
}

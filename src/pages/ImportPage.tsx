import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Boxes,
  Check,
  CheckCircle2,
  FileSpreadsheet,
  PackageCheck,
  Plus,
  Ship,
  Upload,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useToast } from '../components/Toast'
import { Alert, Badge, Button, Card, Field, Input, Segmented, Select, Spinner, cx } from '../components/ui'
import { errorText, fetchLocations, fetchVendors, type Location, type Vendor } from '../lib/data'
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
  type Workbook,
} from '../lib/excel'
import { formatINR, formatNumber, todayISO } from '../lib/format'
import { supabase } from '../lib/supabase'
import { VendorModal } from './VendorsPage'

type Kind = 'opening' | 'received' | 'incoming'

const KINDS: { key: Kind; icon: typeof Boxes; title: string; text: string }[] = [
  { key: 'opening', icon: Boxes, title: 'Current stock', text: 'Items already in a shop or godown — e.g. Mahavir’s stock today.' },
  { key: 'received', icon: PackageCheck, title: 'Goods arrived', text: 'A vendor shipment that has reached the godown or shop.' },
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
  pcs_per_set: number
  price_basis: 'piece' | 'set'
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

const round2 = (n: number) => Math.round(n * 100) / 100
const LOCAL_KEY = 'fl-import-map-opening'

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
  const [vendors, setVendors] = useState<Vendor[]>([])
  const [locations, setLocations] = useState<Location[]>([])
  const [vendorId, setVendorId] = useState('')
  const [locationId, setLocationId] = useState('')
  const [batchDate, setBatchDate] = useState(todayISO())
  const [expected, setExpected] = useState('')
  const [rate, setRate] = useState('')
  const [pct, setPct] = useState('')
  const [notes, setNotes] = useState('')
  const [vendorModal, setVendorModal] = useState(false)
  // step 3
  const [file, setFile] = useState<File | null>(null)
  const [wb, setWb] = useState<Workbook | null>(null)
  const [sheet, setSheet] = useState('')
  const [grid, setGrid] = useState<Grid>([])
  const [headerRow, setHeaderRow] = useState(0)
  const [reading, setReading] = useState(false)
  const fileInput = useRef<HTMLInputElement>(null)
  // step 4
  const [mapping, setMapping] = useState<Mapping>([])
  const [priceBasis, setPriceBasis] = useState<'piece' | 'set'>('piece')
  const [qtyBasis, setQtyBasis] = useState<'piece' | 'set'>('piece')
  const [defaultPcs, setDefaultPcs] = useState('1')
  const [usedSaved, setUsedSaved] = useState(false)
  // step 5
  const [combineDupes, setCombineDupes] = useState(true)
  const [existing, setExisting] = useState<Set<string> | null>(null)
  const [saving, setSaving] = useState(false)
  const [done, setDone] = useState<{ batch_id: string; new_products: number; existing_products: number; lots_created: number } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    fetchVendors(true).then(setVendors)
    fetchLocations(true).then(setLocations)
  }, [])

  const headers = useMemo(() => (grid.length ? headersOf(grid, headerRow) : []), [grid, headerRow])
  const dataRows = useMemo(() => grid.slice(headerRow + 1), [grid, headerRow])
  const isOpening = kind === 'opening'
  const rateNum = rate.trim() ? Number(rate) : null
  const pctNum = pct.trim() ? Number(pct) : null

  // ------------------------------------------------------------ file reading
  async function onFile(f: File) {
    setError(null)
    setReading(true)
    try {
      const book = await readWorkbook(f)
      setFile(f)
      setWb(book)
      const first = book.sheetNames.find((n) => book.rows(n).length > 1) ?? book.sheetNames[0]
      chooseSheet(book, first)
    } catch (e) {
      setError('Could not read this file. Is it an Excel file (.xlsx / .xls / .csv)? ' + errorText(e))
    } finally {
      setReading(false)
    }
  }
  function chooseSheet(book: Workbook, name: string) {
    setSheet(name)
    const g = book.rows(name)
    setGrid(g)
    setHeaderRow(detectHeaderRow(g))
  }

  // When moving to the column step, use the saved mapping or guess.
  async function prepareMapping() {
    let saved: { map: Partial<Record<FieldKey, string>>; price_basis?: 'piece' | 'set'; qty_basis?: 'piece' | 'set'; pcs?: number } | null = null
    if (!isOpening && vendorId) {
      const { data } = await supabase!.from('vendor_import_mappings').select('*').eq('vendor_id', vendorId).maybeSingle()
      if (data) saved = { map: data.column_map, price_basis: data.price_basis, qty_basis: data.qty_basis, pcs: data.default_pcs_per_set }
    } else if (isOpening) {
      try {
        saved = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? 'null')
      } catch {
        saved = null
      }
    }
    if (saved) {
      const m = applySaved(headers, saved.map)
      if (m.some(Boolean)) {
        setMapping(m)
        setPriceBasis(saved.price_basis ?? 'piece')
        setQtyBasis(saved.qty_basis ?? 'piece')
        setDefaultPcs(String(saved.pcs ?? 1))
        setUsedSaved(true)
        return
      }
    }
    const g = guessMapping(headers)
    // an empty column (e.g. pictures pasted in Excel) holds no data: don't guess it
    g.forEach((f, i) => {
      if (f && dataRows.slice(0, 50).every((r) => cellText(r?.[i]) === '')) g[i] = null
    })
    // many vendors put the product name under "Description"
    if (!g.includes('name') && g.includes('description')) g[g.indexOf('description')] = 'name'
    setMapping(g)
    setUsedSaved(false)
  }

  function setColumn(i: number, f: FieldKey | null) {
    setMapping((m) => m.map((x, j) => (j === i ? f : f && x === f ? null : x)))
  }

  // ------------------------------------------------------------ build rows
  const built: BuildResult = useMemo(() => {
    const col = (k: FieldKey) => mapping.indexOf(k)
    const c = Object.fromEntries(FIELDS.map((f) => [f.key, col(f.key)])) as Record<FieldKey, number>
    const out: Built[] = []
    const errors: BuildResult['errors'] = []
    const byKey = new Map<string, Built>()
    let combined = 0
    const defPcs = Math.max(1, Math.round(Number(defaultPcs) || 1))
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
      const pcsRaw = num('pcs_per_set')
      const qtyRaw = num('quantity')
      const rmbRaw = num('rmb_price')
      const landRaw = num('landing')
      const whlRaw = num('wholesale')
      const bad = (
        [
          ['Pieces per set', pcsRaw],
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
      const pcs = pcsRaw && pcsRaw >= 1 ? Math.round(pcsRaw) : defPcs
      const perPiece = (v: number | null) => (v === null ? null : priceBasis === 'set' ? v / pcs : v)
      const rmbPiece = perPiece(rmbRaw)
      let landing = perPiece(landRaw)
      if (landing === null && rmbPiece !== null && rateNum) landing = rmbPiece * rateNum
      let wholesale = perPiece(whlRaw)
      if (wholesale === null && landing !== null && pctNum !== null) wholesale = landing * (1 + pctNum / 100)
      const qty = qtyRaw === null ? 0 : Math.round(qtyBasis === 'set' ? qtyRaw * pcs : qtyRaw)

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
        pcs_per_set: pcs,
        price_basis: priceBasis,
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
  }, [dataRows, mapping, headers, headerRow, priceBasis, qtyBasis, defaultPcs, rateNum, pctNum, combineDupes])

  // Which models already exist? (for the summary)
  useEffect(() => {
    if (step !== 4 || !built.ok.length) return
    setExisting(null)
    supabase!
      .rpc('existing_models', { p_models: built.ok.map((b) => b.model_no) })
      .then(({ data }) => setExisting(new Set(((data as { input_model: string }[]) ?? []).map((d) => normalizeModel(d.input_model)))))
  }, [step, built.ok])

  // ------------------------------------------------------------ save
  async function save() {
    setSaving(true)
    setError(null)
    try {
      // remember the column choices for next time
      const savedMap = toSaved(headers, mapping)
      if (isOpening) {
        localStorage.setItem(LOCAL_KEY, JSON.stringify({ map: savedMap, price_basis: priceBasis, qty_basis: qtyBasis, pcs: Number(defaultPcs) || 1 }))
      } else if (vendorId) {
        await supabase!.from('vendor_import_mappings').upsert({
          vendor_id: vendorId,
          sheet_name: sheet,
          header_row: headerRow + 1,
          column_map: savedMap,
          price_basis: priceBasis,
          qty_basis: qtyBasis,
          default_pcs_per_set: Math.max(1, Math.round(Number(defaultPcs) || 1)),
        })
      }
      const { data, error } = await supabase!.rpc('import_file', {
        p_kind: isOpening ? 'opening' : 'purchase',
        p_status: kind === 'incoming' ? 'incoming' : 'received',
        p_vendor_id: vendorId || null,
        p_location_id: locationId || null,
        p_batch_date: batchDate || null,
        p_expected_date: expected || null,
        p_landed_rate: rateNum,
        p_wholesale_pct: pctNum,
        p_file_name: file?.name ?? null,
        p_sheet_name: sheet,
        p_notes: notes,
        p_rows: built.ok.map((b) => ({
          model_no: b.model_no,
          name: b.name,
          description: b.description,
          category: b.category,
          photo_url: b.photo_url,
          rmb_price: b.rmb_price,
          qty_pieces: b.qty_pieces,
          pcs_per_set: b.pcs_per_set,
          price_basis: b.price_basis,
          landing_per_piece: b.landing_per_piece,
          wholesale_per_piece: b.wholesale_per_piece,
          wholesale_pct: b.wholesale_pct,
          source_row: b.row,
          extra: Object.keys(b.extra).length ? b.extra : null,
        })),
      })
      if (error) throw error
      setDone(data)
      toast.success('Import saved')
    } catch (e) {
      setError(errorText(e))
    } finally {
      setSaving(false)
    }
  }

  function restart() {
    setStep(0)
    setKind(null)
    setFile(null)
    setWb(null)
    setGrid([])
    setMapping([])
    setDone(null)
    setError(null)
    setNotes('')
  }

  // ------------------------------------------------------------ validation per step
  const detailsError =
    kind !== 'incoming' && !locationId
      ? 'Choose where the goods are.'
      : kind !== 'opening' && !vendorId
        ? 'Choose the vendor.'
        : rate.trim() && !(Number(rate) > 0)
          ? 'Landed rate must be a number like 14.'
          : pct.trim() && !(Number(pct) >= 0)
            ? 'Wholesale % must be a number like 30.'
            : null
  const hasModel = mapping.includes('model_no')

  // ------------------------------------------------------------ screens
  if (done) {
    return (
      <div className="animate-fade-up mx-auto max-w-xl">
        <Card className="p-8 text-center">
          <CheckCircle2 className="mx-auto h-14 w-14 text-emerald-400" />
          <h1 className="mt-4 text-2xl font-semibold">Import saved</h1>
          <div className="mt-6 grid grid-cols-3 gap-3 text-center">
            {[
              ['Items', done.lots_created],
              ['New products', done.new_products],
              ['Already known', done.existing_products],
            ].map(([l, v]) => (
              <div key={l} className="rounded-2xl bg-white/[0.05] p-3">
                <p className="tabular text-2xl font-semibold">{formatNumber(v as number)}</p>
                <p className="text-xs text-zinc-400">{l}</p>
              </div>
            ))}
          </div>
          <div className="mt-8 flex flex-col gap-2 sm:flex-row sm:justify-center">
            <Button onClick={() => navigate(`/shipments/${done.batch_id}`)}>Check / fill prices</Button>
            <Button variant="secondary" onClick={restart}>Import another file</Button>
          </div>
        </Card>
      </div>
    )
  }

  return (
    <div className="animate-fade-up mx-auto max-w-4xl">
      <div className="mb-5 flex items-center justify-between">
        <h1 className="text-2xl font-semibold tracking-tight">Import Excel</h1>
        <Link to="/shipments" className="text-sm text-zinc-400 hover:text-white">Past imports →</Link>
      </div>
      <Stepper step={step} />

      {/* STEP 1 — what kind of file */}
      {step === 0 && (
        <div>
          <h2 className="mb-4 text-lg font-medium">What is in this Excel?</h2>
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
            {kind !== 'opening' ? (
              <Field label="Vendor">
                <div className="flex gap-2">
                  <Select value={vendorId} onChange={(e) => setVendorId(e.target.value)} className="flex-1">
                    <option value="">Choose vendor…</option>
                    {vendors.map((v) => (
                      <option key={v.id} value={v.id}>{v.name}</option>
                    ))}
                  </Select>
                  <Button variant="secondary" icon={<Plus className="h-4 w-4" />} onClick={() => setVendorModal(true)}>
                    New
                  </Button>
                </div>
              </Field>
            ) : (
              <Field label="Vendor (optional)">
                <Select value={vendorId} onChange={(e) => setVendorId(e.target.value)}>
                  <option value="">No vendor / mixed</option>
                  {vendors.map((v) => (
                    <option key={v.id} value={v.id}>{v.name}</option>
                  ))}
                </Select>
              </Field>
            )}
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
              Landing = RMB price × landed rate. Wholesale = landing + %. You can change any item later.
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
            <Button disabled={!!detailsError} onClick={() => setStep(2)}>
              Next <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </Card>
      )}

      {/* STEP 3 — file */}
      {step === 2 && (
        <Card className="space-y-5 p-5 sm:p-6">
          <h2 className="text-lg font-medium">Choose the Excel file</h2>
          <button
            onClick={() => fileInput.current?.click()}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault()
              const f = e.dataTransfer.files?.[0]
              if (f) onFile(f)
            }}
            className="flex w-full flex-col items-center justify-center rounded-3xl border-2 border-dashed border-white/15 px-6 py-12 text-center transition-colors hover:border-brand-500/60 hover:bg-brand-500/5"
          >
            {reading ? (
              <Spinner className="h-8 w-8" />
            ) : file ? (
              <>
                <FileSpreadsheet className="h-10 w-10 text-emerald-400" />
                <p className="mt-3 font-medium">{file.name}</p>
                <p className="text-sm text-zinc-400">{formatNumber(grid.length)} rows · tap to choose another file</p>
              </>
            ) : (
              <>
                <Upload className="h-10 w-10 text-zinc-500" />
                <p className="mt-3 text-lg font-medium">Tap to choose a file</p>
                <p className="text-sm text-zinc-400">or drop it here · .xlsx, .xls or .csv</p>
              </>
            )}
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".xlsx,.xls,.xlsm,.csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) onFile(f)
              e.target.value = ''
            }}
          />

          {wb && (
            <div className="grid gap-4 sm:grid-cols-2">
              {wb.sheetNames.length > 1 && (
                <Field label="Sheet">
                  <Select value={sheet} onChange={(e) => chooseSheet(wb, e.target.value)}>
                    {wb.sheetNames.map((n) => (
                      <option key={n} value={n}>{n}</option>
                    ))}
                  </Select>
                </Field>
              )}
              <Field label="Heading row (column names)" hint="We found it automatically. Change it if the preview looks wrong.">
                <Select value={headerRow} onChange={(e) => setHeaderRow(Number(e.target.value))}>
                  {grid.slice(0, 30).map((r, i) => (
                    <option key={i} value={i}>
                      Row {i + 1}: {(r ?? []).map(cellText).filter(Boolean).slice(0, 4).join(' | ').slice(0, 60) || '(empty)'}
                    </option>
                  ))}
                </Select>
              </Field>
            </div>
          )}

          {wb && headers.length > 0 && (
            <div className="overflow-x-auto rounded-2xl ring-1 ring-white/[0.07]">
              <table className="min-w-full text-sm">
                <thead className="bg-white/[0.04]">
                  <tr>
                    {headers.map((h) => (
                      <th key={h} className="whitespace-nowrap px-3 py-2 text-left font-medium text-zinc-200">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {dataRows.slice(0, 5).map((r, i) => (
                    <tr key={i}>
                      {headers.map((h, j) => (
                        <td key={h} className="max-w-48 truncate whitespace-nowrap px-3 py-2 text-zinc-400">{cellText(r?.[j])}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {error && <Alert>{error}</Alert>}
          <div className="flex justify-between">
            <Button variant="secondary" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => setStep(1)}>Back</Button>
            <Button
              disabled={!wb || headers.length === 0}
              onClick={async () => {
                await prepareMapping()
                setStep(3)
              }}
            >
              Next <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </Card>
      )}

      {/* STEP 4 — match columns */}
      {step === 3 && (
        <Card className="space-y-5 p-5 sm:p-6">
          <div>
            <h2 className="text-lg font-medium">Which column is which?</h2>
            <p className="mt-1 text-sm text-zinc-400">
              {usedSaved ? 'We used your choices from last time for this vendor. ' : 'We made a first guess. '}
              Change any that are wrong. Columns set to “Don’t import” are kept as notes.
            </p>
          </div>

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
                    {FIELDS.map((f) => (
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

          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Prices in this file are per">
              <Segmented value={priceBasis} onChange={setPriceBasis} options={[{ value: 'piece', label: 'Piece' }, { value: 'set', label: 'Set' }]} />
            </Field>
            <Field label="Quantity in this file is in">
              <Segmented value={qtyBasis} onChange={setQtyBasis} options={[{ value: 'piece', label: 'Pieces' }, { value: 'set', label: 'Sets' }]} />
            </Field>
            <Field label="Pieces per set (if no column)">
              <Input type="number" inputMode="numeric" min={1} value={defaultPcs} onChange={(e) => setDefaultPcs(e.target.value)} />
            </Field>
          </div>

          {!hasModel && <Alert tone="amber">Please choose which column is the <b>Model number</b>.</Alert>}
          <div className="flex justify-between">
            <Button variant="secondary" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => setStep(2)}>Back</Button>
            <Button disabled={!hasModel} onClick={() => setStep(4)}>
              Next <ArrowRight className="h-4 w-4" />
            </Button>
          </div>
        </Card>
      )}

      {/* STEP 5 — check & save */}
      {step === 4 && (
        <div className="space-y-5">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Items to import', built.ok.length, ''],
              ['New products', existing ? built.ok.filter((b) => !existing.has(normalizeModel(b.model_no))).length : null, ''],
              ['Already known', existing ? built.ok.filter((b) => existing.has(normalizeModel(b.model_no))).length : null, ''],
              ['Rows with problems', built.errors.length, built.errors.length ? 'text-amber-300' : ''],
            ].map(([l, v, c]) => (
              <Card key={l as string} className="px-4 py-3">
                <p className="text-xs text-zinc-400">{l}</p>
                <p className={cx('tabular text-2xl font-semibold', c as string)}>{v === null ? '…' : formatNumber(v as number)}</p>
              </Card>
            ))}
          </div>

          <Card className="p-4 sm:p-5">
            <label className="flex items-center gap-3 text-sm">
              <input type="checkbox" checked={combineDupes} onChange={(e) => setCombineDupes(e.target.checked)} className="h-5 w-5 accent-[#ed1c24]" />
              If the same model appears twice in the file, add the quantities together
              {built.combined > 0 && <Badge tone="amber">{built.combined} combined</Badge>}
            </label>
            <p className="mt-2 text-sm text-zinc-400">
              {mapping.includes('quantity') ? '' : 'No quantity column chosen — stock will be 0. '}
              {!mapping.includes('landing') && !rateNum ? 'No landing price — you can fill prices after saving. ' : ''}
              Old imports and their prices are never changed.
            </p>
          </Card>

          {built.errors.length > 0 && (
            <Card className="p-4 sm:p-5">
              <p className="flex items-center gap-2 font-medium text-amber-300">
                <AlertTriangle className="h-4 w-4" /> These rows will be skipped — fix them in Excel and import again, or add them by hand later
              </p>
              <ul className="mt-3 max-h-48 space-y-1 overflow-y-auto text-sm">
                {built.errors.map((e, i) => (
                  <li key={i} className="text-zinc-300">
                    Row {e.row}{e.model && <> · <b>{e.model}</b></>}: <span className="text-zinc-400">{e.message}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}

          <Card>
            <div className="border-b border-white/[0.06] px-4 py-3 text-sm text-zinc-400 sm:px-5">
              Preview (first 50) — prices per piece in ₹
            </div>
            <div className="overflow-x-auto">
              <table className="min-w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-zinc-500">
                  <tr>
                    <th className="px-4 py-2 font-medium">Model</th>
                    <th className="px-3 py-2 font-medium">Name</th>
                    <th className="px-3 py-2 text-right font-medium">Qty (pcs)</th>
                    <th className="px-3 py-2 text-right font-medium">RMB</th>
                    <th className="px-3 py-2 text-right font-medium">Landing</th>
                    <th className="px-4 py-2 text-right font-medium">Wholesale</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {built.ok.slice(0, 50).map((b) => (
                    <tr key={b.row}>
                      <td className="whitespace-nowrap px-4 py-2 font-medium">
                        {b.model_no}
                        {existing && !existing.has(normalizeModel(b.model_no)) && <Badge tone="green" className="ml-2">new</Badge>}
                      </td>
                      <td className="max-w-56 truncate px-3 py-2 text-zinc-400">{b.name ?? '—'}</td>
                      <td className="tabular px-3 py-2 text-right">{formatNumber(b.qty_pieces)}{b.pcs_per_set > 1 && <span className="text-zinc-500"> ({b.pcs_per_set}/set)</span>}</td>
                      <td className="tabular px-3 py-2 text-right text-zinc-400">{b.rmb_price ?? '—'}</td>
                      <td className="tabular px-3 py-2 text-right">{formatINR(b.landing_per_piece)}</td>
                      <td className="tabular px-4 py-2 text-right">{formatINR(b.wholesale_per_piece)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          {error && <Alert>{error}</Alert>}
          <div className="flex justify-between">
            <Button variant="secondary" icon={<ArrowLeft className="h-4 w-4" />} onClick={() => setStep(3)}>Back</Button>
            <Button size="lg" loading={saving} disabled={!built.ok.length} icon={<Check className="h-5 w-5" />} onClick={save}>
              Save {formatNumber(built.ok.length)} items
            </Button>
          </div>
        </div>
      )}

      <VendorModal
        open={vendorModal}
        vendor={null}
        onClose={() => setVendorModal(false)}
        onSaved={(v) => {
          setVendorModal(false)
          setVendors((vs) => [...vs, v].sort((a, b) => a.name.localeCompare(b.name)))
          setVendorId(v.id)
        }}
      />
    </div>
  )
}

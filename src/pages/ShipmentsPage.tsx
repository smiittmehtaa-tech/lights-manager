import { Boxes, FileSpreadsheet, PackageCheck, Plus, Ship } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useToast } from '../components/Toast'
import { Alert, Badge, Button, Card, EmptyState, Field, Input, Modal, PageHeader, Segmented, Select, Spinner } from '../components/ui'
import { errorText, fetchLocations, type Location } from '../lib/data'
import { formatDate, formatNumber, todayISO } from '../lib/format'
import { supabase } from '../lib/supabase'

export interface Batch {
  id: string
  kind: 'purchase' | 'opening'
  status: 'incoming' | 'received'
  batch_date: string
  expected_date: string | null
  received_date: string | null
  landed_rate: number | null
  wholesale_pct: number | null
  file_name: string | null
  notes: string | null
  location_id: string | null
  vendor_id: string | null
  vendors: { name: string } | null
  locations: { name: string } | null
  purchase_lots: { count: number }[]
}

export const batchTitle = (b: Batch) =>
  b.file_name?.replace(/\.(xlsx|xlsm|xls|csv)$/i, '') ||
  (b.kind === 'opening' ? 'Stock count' : b.status === 'incoming' ? 'Goods on the way' : 'Shipment')

/** Ask where goods arrived, then add them to stock there. */
export function ReceiveModal({ batch, onClose, onDone }: { batch: Batch | null; onClose: () => void; onDone: () => void }) {
  const [locations, setLocations] = useState<Location[]>([])
  const [loc, setLoc] = useState('')
  const [date, setDate] = useState(todayISO())
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (!batch) return
    fetchLocations(true).then(setLocations)
    setLoc(batch.location_id ?? '')
    setDate(todayISO())
    setError(null)
  }, [batch])
  async function go() {
    if (!loc) return setError('Choose where the goods arrived.')
    setBusy(true)
    const { error } = await supabase!.rpc('receive_batch', { p_batch_id: batch!.id, p_location_id: loc, p_date: date })
    setBusy(false)
    if (error) return setError(errorText(error))
    onDone()
  }
  return (
    <Modal
      open={!!batch}
      onClose={onClose}
      title="Goods have arrived"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>Cancel</Button>
          <Button loading={busy} onClick={go}>Add to stock</Button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-sm text-zinc-400">All items of this shipment will be added to stock at the place you choose.</p>
        <Field label="Arrived at">
          <Select value={loc} onChange={(e) => setLoc(e.target.value)}>
            <option value="">Choose shop or godown…</option>
            {locations.map((l) => (
              <option key={l.id} value={l.id}>{l.name}</option>
            ))}
          </Select>
        </Field>
        <Field label="Arrival date">
          <Input type="date" value={date} max={todayISO()} onChange={(e) => setDate(e.target.value)} />
        </Field>
        {error && <Alert>{error}</Alert>}
      </div>
    </Modal>
  )
}

export default function ShipmentsPage() {
  const toast = useToast()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [filter, setFilter] = useState<'all' | 'incoming' | 'received'>(params.get('show') === 'incoming' ? 'incoming' : 'all')
  const [batches, setBatches] = useState<Batch[] | null>(null)
  const [receiving, setReceiving] = useState<Batch | null>(null)

  const load = useCallback(async () => {
    let q = supabase!
      .from('import_batches')
      .select('*, vendors(name), locations(name), purchase_lots(count)')
      .order('batch_date', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(300)
    if (filter !== 'all') q = q.eq('status', filter)
    const { data, error } = await q
    if (error) toast.error(errorText(error))
    setBatches((data as Batch[]) ?? [])
  }, [filter, toast])
  useEffect(() => {
    load()
  }, [load])

  return (
    <div className="animate-fade-up">
      <PageHeader
        title="Uploads & prices"
        subtitle="Every Excel you uploaded. Open one to fill its prices, or mark goods as arrived."
        actions={<Button icon={<Plus className="h-4 w-4" />} onClick={() => navigate('/import')}>Upload Excel</Button>}
      />
      <div className="mb-4 max-w-md">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'all', label: 'All' },
            { value: 'incoming', label: 'On the way' },
            { value: 'received', label: 'Arrived' },
          ]}
        />
      </div>
      <Card>
        {batches === null ? (
          <div className="flex justify-center py-14"><Spinner /></div>
        ) : batches.length === 0 ? (
          <EmptyState icon={<FileSpreadsheet className="h-6 w-6" />} title="Nothing here yet">
            Import an Excel to see it here.
          </EmptyState>
        ) : (
          <ul className="divide-y divide-white/[0.06]">
            {batches.map((b) => {
              const Icon = b.status === 'incoming' ? Ship : b.kind === 'opening' ? Boxes : PackageCheck
              return (
                <li key={b.id} className="flex flex-wrap items-center gap-3 px-4 py-4 sm:flex-nowrap sm:px-5">
                  <Link to={`/shipments/${b.id}`} className="flex min-w-0 flex-1 items-center gap-4">
                    <span className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl ${b.status === 'incoming' ? 'bg-amber-500/15 text-amber-300' : 'bg-white/[0.06] text-zinc-300'}`}>
                      <Icon className="h-6 w-6" />
                    </span>
                    <span className="min-w-0">
                      <span className="flex flex-wrap items-center gap-2 font-medium">
                        {batchTitle(b)}
                        {b.status === 'incoming' ? <Badge tone="amber">On the way</Badge> : b.kind === 'opening' ? <Badge>Stock list</Badge> : <Badge tone="green">Arrived</Badge>}
                      </span>
                      <span className="block truncate text-sm text-zinc-400">
                        {formatDate(b.batch_date)} · {formatNumber(b.purchase_lots?.[0]?.count ?? 0)} items
                        {b.locations?.name ? ` · ${b.locations.name}` : ''}
                        {b.status === 'incoming' && b.expected_date ? ` · expected ${formatDate(b.expected_date)}` : ''}
                        {b.landed_rate ? ` · rate ₹${b.landed_rate}` : ''}
                      </span>
                    </span>
                  </Link>
                  {b.status === 'incoming' && (
                    <Button size="sm" variant="secondary" icon={<PackageCheck className="h-4 w-4" />} onClick={() => setReceiving(b)}>
                      Mark arrived
                    </Button>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </Card>
      <ReceiveModal
        batch={receiving}
        onClose={() => setReceiving(null)}
        onDone={() => {
          setReceiving(null)
          toast.success('Added to stock')
          load()
        }}
      />
    </div>
  )
}

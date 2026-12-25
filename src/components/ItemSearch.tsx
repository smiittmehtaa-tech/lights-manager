import { Search, X } from 'lucide-react'
import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react'
import { formatNumber } from '../lib/format'
import { supabase } from '../lib/supabase'
import { ProductPhoto } from './ProductPhoto'
import { cx } from './ui'

export interface Suggestion {
  product_id: string
  model_no: string
  product_name: string | null
  photo_path: string | null
  photo_url: string | null
  source: string | null
  stock: number | null
  here: number | null
}

const PAUSE = 250 // ms after the last key before asking the database

/** Marks the typed part inside a model number ("55" in A-550), ignoring spaces and dashes. */
function Marked({ text, q }: { text: string; q: string }) {
  const key = q.replace(/[\s\-_./\\]+/g, '').toLowerCase()
  if (!key) return <>{text}</>
  const kept = [...text].map((c, i) => ({ c: c.toLowerCase(), i })).filter((x) => !/[\s\-_./\\]/.test(x.c))
  const at = kept.map((x) => x.c).join('').indexOf(key)
  if (at < 0) return <>{text}</>
  const from = kept[at].i
  const to = kept[at + key.length - 1].i + 1
  return <>{text.slice(0, from)}<span className="text-brand-400">{text.slice(from, to)}</span>{text.slice(to)}</>
}

/**
 * Model search box with suggestions while typing. Tap one, or arrow keys + Enter.
 * onEnter: what Enter does when nothing is highlighted. Without it, Enter takes the first match.
 */
export function ItemSearch({
  value, onChange, onPick, onEnter, locationId, placeholder = 'Model number or name', big = true, autoFocus, inputRef, right, label,
}: {
  value: string
  onChange: (v: string) => void
  onPick: (s: Suggestion) => void
  onEnter?: () => void
  locationId?: string | null
  placeholder?: string
  big?: boolean
  autoFocus?: boolean
  inputRef?: Ref<HTMLInputElement>
  right?: ReactNode
  label?: string
}) {
  const [rows, setRows] = useState<Suggestion[] | null>(null)
  const [rowsFor, setRowsFor] = useState('')
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [failed, setFailed] = useState(false)
  const waiting = useRef(false) // Enter pressed before the answer came
  const list = useRef<HTMLUListElement>(null)
  const pickRef = useRef(onPick)
  pickRef.current = onPick
  const id = useId()
  const term = value.trim()

  useEffect(() => {
    if (!open || !term) {
      setRows(null)
      return
    }
    let alive = true
    const t = setTimeout(async () => {
      const { data, error } = await supabase!.rpc('suggest_items', { p_query: term, p_location_id: locationId || null })
      if (!alive) return
      const found = (data as Suggestion[]) ?? []
      setFailed(!!error)
      setRows(found)
      setRowsFor(term)
      setActive(-1)
      if (waiting.current) {
        waiting.current = false
        if (found[0]) {
          setOpen(false)
          pickRef.current(found[0])
        }
      }
    }, PAUSE)
    return () => {
      alive = false
      clearTimeout(t)
    }
  }, [term, open, locationId])

  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: 'nearest' })
  }, [active])

  function pick(s: Suggestion) {
    setOpen(false)
    setActive(-1)
    onPick(s)
  }
  const show = open && !!term && rows !== null

  return (
    <div className="relative">
      <Search className={cx('pointer-events-none absolute top-1/2 -translate-y-1/2 text-zinc-500', big ? 'left-5 h-6 w-6' : 'left-4 h-5 w-5')} />
      <input
        ref={inputRef}
        role="combobox"
        aria-label={label ?? placeholder}
        aria-expanded={show}
        aria-controls={id}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${id}-${active}` : undefined}
        value={value}
        autoFocus={autoFocus}
        onChange={(e) => {
          waiting.current = false
          onChange(e.target.value)
          setOpen(true)
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            if (!open) return setOpen(true)
            const n = rows?.length ?? 0
            if (n) setActive((a) => (e.key === 'ArrowDown' ? (a + 1) % n : a <= 0 ? n - 1 : a - 1))
          } else if (e.key === 'Escape') {
            setOpen(false)
          } else if (e.key === 'Enter' && term) {
            e.preventDefault()
            if (show && active >= 0 && rows![active]) return pick(rows![active])
            if (onEnter) {
              setOpen(false)
              return onEnter()
            }
            if (show && rowsFor === term) {
              if (rows![0]) pick(rows![0])
            } else {
              waiting.current = true
              setOpen(true)
            }
          }
        }}
        placeholder={placeholder}
        autoCapitalize="characters"
        autoCorrect="off"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="search"
        className={cx(
          'w-full rounded-2xl border-0 bg-zinc-900 text-white ring-1 ring-white/10 outline-none placeholder:text-zinc-500 focus:ring-2 focus:ring-brand-500',
          big ? 'h-16 pl-14 text-xl placeholder:text-lg' : 'h-13 pl-12 text-lg',
          right ? 'pr-28' : 'pr-14',
        )}
      />
      {right ?? (value && (
        <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => onChange('')} aria-label="Clear" className="absolute right-2 top-1/2 flex h-11 w-11 -translate-y-1/2 items-center justify-center rounded-xl text-zinc-400 hover:bg-white/10">
          <X className="h-5 w-5" />
        </button>
      ))}
      {show && (
        <div className="absolute inset-x-0 top-full z-40 mt-2 overflow-hidden rounded-2xl bg-zinc-900 shadow-2xl shadow-black/70 ring-1 ring-white/15" onMouseDown={(e) => e.preventDefault()}>
          {rows!.length === 0 ? (
            <p className="px-5 py-5 text-zinc-400">{failed ? 'Search did not work. Check the internet and try again.' : `No item found for “${rowsFor}”.`}</p>
          ) : (
            <ul ref={list} id={id} role="listbox" className="max-h-[min(24rem,50dvh)] divide-y divide-white/[0.06] overflow-y-auto overscroll-contain">
              {rows!.map((s, i) => (
                <li
                  key={s.product_id}
                  id={`${id}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onClick={() => pick(s)}
                  className={cx('flex min-h-16 cursor-pointer items-center gap-3 px-4 py-2.5', i === active ? 'bg-white/10' : 'hover:bg-white/[0.05]')}
                >
                  {(s.photo_path || s.photo_url) && <ProductPhoto path={s.photo_path} link={s.photo_url} className="h-12 w-12 rounded-xl" />}
                  <span className="min-w-0 flex-1">
                    <span className="block text-lg font-semibold break-words"><Marked text={s.model_no} q={rowsFor} /></span>
                    <span className="block truncate text-sm text-zinc-400">{[s.product_name, s.source].filter(Boolean).join(' · ')}</span>
                  </span>
                  {s.stock !== null && (
                    <span className="text-right">
                      <span className={cx('tabular block text-2xl font-bold', (locationId ? s.here! : s.stock) > 0 ? 'text-emerald-300' : 'text-zinc-500')}>{formatNumber(locationId ? s.here : s.stock)}</span>
                      <span className="block text-xs text-zinc-400">{locationId ? (s.stock > s.here! ? `here · ${formatNumber(s.stock)} in all` : 'here') : 'in stock'}</span>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  )
}

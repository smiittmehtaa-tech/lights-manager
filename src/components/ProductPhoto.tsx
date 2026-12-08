import { ImageOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { photoUrl } from '../lib/data'
import { cx } from './ui'

/** Shows a product photo (uploaded or from Excel link), or a placeholder. */
export function ProductPhoto({
  path,
  link,
  className,
}: {
  path: string | null
  link: string | null
  className?: string
}) {
  const [src, setSrc] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    let alive = true
    setFailed(false)
    photoUrl(path, link).then((u) => alive && setSrc(u))
    return () => {
      alive = false
    }
  }, [path, link])
  return (
    <div className={cx('flex shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-white/[0.05] ring-1 ring-white/[0.06]', className ?? 'h-20 w-20')}>
      {src && !failed ? (
        <img src={src} alt="" className="h-full w-full object-cover" onError={() => setFailed(true)} loading="lazy" />
      ) : (
        <ImageOff className="h-1/3 w-1/3 text-zinc-600" />
      )}
    </div>
  )
}

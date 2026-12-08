import { Hammer } from 'lucide-react'
import { Card } from '../components/ui'

export default function ComingSoonPage({ title, text }: { title: string; text: string }) {
  return (
    <div className="animate-fade-up">
      <h1 className="mb-6 text-2xl font-semibold tracking-tight">{title}</h1>
      <Card className="flex flex-col items-center px-6 py-16 text-center">
        <span className="mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-brand-500/15 text-brand-400">
          <Hammer className="h-7 w-7" />
        </span>
        <p className="text-lg font-semibold">Being built next</p>
        <p className="mt-1 max-w-sm text-sm text-zinc-400">{text}</p>
      </Card>
    </div>
  )
}

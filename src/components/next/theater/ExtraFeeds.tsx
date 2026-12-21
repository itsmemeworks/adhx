'use client'
import Link from 'next/link'
import { CalendarDays, Inbox } from 'lucide-react'
import type { BlendMode } from '@/lib/feed/blend'
import { cn } from '@/lib/utils'
import { feedPlayHref } from './queue'

/** A second row keeps the four audience filters usable at phone widths. */
export function ExtraFeeds({
  mode,
  onChange,
}: {
  mode?: BlendMode
  onChange?: (mode: BlendMode) => void
}) {
  return (
    <nav aria-label="For you" className="grid w-full min-w-0 shrink-0 grid-cols-2 gap-1.5">
      {(['sent', 'weekly'] as const).map((id) => {
        const Icon = id === 'sent' ? Inbox : CalendarDays
        const text = id === 'sent' ? 'Sent to me' : 'Weekly highlights'
        const content = (
          <>
            <Icon aria-hidden className="h-4 w-4 shrink-0" />
            <span>{text}</span>
          </>
        )
        const className = cn(
          'flex min-h-11 min-w-0 items-center justify-center gap-1.5 rounded-[14px] px-1.5 py-1 text-center text-[13px] font-bold leading-tight',
          mode === id
            ? 'bg-nx-accent text-black'
            : 'bg-nx-plate text-nx-cream hover:bg-nx-plate-hover',
        )
        return onChange ? (
          <button
            key={id}
            type="button"
            aria-pressed={id === mode}
            onClick={() => onChange(id)}
            className={className}
          >
            {content}
          </button>
        ) : (
          <Link prefetch={false} key={id} href={feedPlayHref(id)} className={className}>
            {content}
          </Link>
        )
      })}
    </nav>
  )
}

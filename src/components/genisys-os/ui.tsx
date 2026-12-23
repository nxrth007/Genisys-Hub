'use client'

import { forwardRef, useEffect, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { Loader2, X } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * Genisys OS's UI kit. The look is the entrance screen's (black, white and
 * grey, square milled edges): its rules and the .gos-* classes are in
 * src/app/genisys-os/os.css. GoHighLevel sets the structure of the pages.
 */

/** fetch → JSON, throwing the API's error message. */
export async function hlFetch<T>(url: string, init?: RequestInit & { json?: unknown }): Promise<T> {
  const { json, ...rest } = init ?? {}
  const res = await fetch(url, {
    ...rest,
    ...(json !== undefined ? { body: JSON.stringify(json), headers: { 'content-type': 'application/json', ...(rest.headers ?? {}) } } : {}),
  })
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; detail?: string }
  if (!res.ok) throw new Error(data.error || data.detail || `Request failed (${res.status})`)
  return data
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger' | 'success'
  size?: 'sm' | 'md'
  loading?: boolean
  icon?: ReactNode
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'secondary', size = 'md', loading, icon, className, children, disabled, ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      disabled={disabled || loading}
      className={cn(
        'gos-btn inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md font-medium disabled:cursor-not-allowed disabled:opacity-50',
        size === 'sm' ? 'h-8 px-3 text-[12.5px]' : 'h-9 px-4 text-[13px]',
        variant === 'primary' && 'gos-btn-primary',
        variant === 'secondary' && 'gos-btn-steel text-foreground',
        variant === 'ghost' && 'text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground',
        // Outlined until you're on it: the filled block is the white one's.
        variant === 'danger' && 'border border-destructive/50 bg-destructive/10 text-destructive hover:border-destructive hover:bg-destructive hover:text-destructive-foreground',
        variant === 'success' && 'border border-success/50 bg-success/10 text-success hover:border-success hover:bg-success hover:text-success-foreground',
        className,
      )}
      {...rest}
    >
      {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : icon}
      {children}
    </button>
  )
})

export function Card({ className, children, ...rest }: React.HTMLAttributes<HTMLDivElement>) {
  return (
    <div className={cn('gos-slab rounded-xl border border-border', className)} {...rest}>
      {children}
    </div>
  )
}

const field = 'gos-field w-full rounded-md px-3 text-[13px] text-foreground outline-none placeholder:text-muted-foreground/60 disabled:opacity-60'

export function Label({ children, hint }: { children: ReactNode; hint?: ReactNode }) {
  return (
    <span className="flex flex-col gap-0.5">
      <span className="text-[12.5px] font-medium text-foreground/75">{children}</span>
      {hint && <span className="text-[12px] font-normal text-muted-foreground/80">{hint}</span>}
    </span>
  )
}

export const Input = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function Input({ className, ...rest }, ref) {
  return <input ref={ref} className={cn(field, 'h-9', className)} {...rest} />
})

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaHTMLAttributes<HTMLTextAreaElement>>(function Textarea({ className, ...rest }, ref) {
  return <textarea ref={ref} className={cn(field, 'py-2 leading-relaxed', className)} {...rest} />
})

export function Select({ className, children, ...rest }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn(field, 'h-9 cursor-pointer pr-8', className)} {...rest}>
      {children}
    </select>
  )
}

export function Field({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cn('flex flex-col gap-1.5', className)}>
      <Label hint={hint}>{label}</Label>
      {children}
    </label>
  )
}

/** The pip's colour: the state. Blue and purple are plain white (in progress, or just a kind of thing). */
const BADGE = {
  gray: 'text-foreground/35',
  blue: 'text-foreground',
  green: 'text-success',
  amber: 'text-warning',
  red: 'text-destructive',
  purple: 'text-foreground',
}

/** A steel tag. A state (green, amber, red) shows as a pip, never as a fill; `dot` gives the others one too. */
export function Badge({
  color = 'gray',
  children,
  className,
  dot = color === 'green' || color === 'amber' || color === 'red',
  verbatim,
}: {
  color?: keyof typeof BADGE
  children: ReactNode
  className?: string
  dot?: boolean
  /** Someone's own words (a contact's tag): shown exactly as they typed them. */
  verbatim?: boolean
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-2 whitespace-nowrap rounded-md border border-border bg-foreground/[0.045] px-2 py-[3px] text-[11.5px] font-medium leading-none',
        color === 'gray' ? 'text-muted-foreground' : 'text-foreground/90',
        className,
      )}
    >
      {dot && <span className={cn('gos-pip', BADGE[color])} />}
      {/* Statuses come through as the database writes them ("won", "draft"). */}
      <span className={cn('inline-block py-px', !verbatim && 'first-letter:uppercase')}>{children}</span>
    </span>
  )
}

export function PageHeader({ title, description, actions }: { title: ReactNode; description?: ReactNode; actions?: ReactNode }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4">
      <div className="min-w-0">
        <h1 className="gos-title text-[25px] sm:text-[32px]">{title}</h1>
        {description && <p className="mt-1.5 max-w-3xl text-[13.5px] leading-relaxed text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  width = 'max-w-lg',
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  children: ReactNode
  footer?: ReactNode
  width?: string
}) {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, onClose])
  if (!open) return null
  // A phone (under 640px) gets a sheet from the bottom: the fields scroll, the buttons stay in reach,
  // and on a touch screen it fits above the keyboard (gos-fit, globals.css). Wider: the centred dialog.
  return (
    <div
      className="gos-fit fixed inset-0 z-50 flex items-end justify-center overflow-y-auto bg-black/75 backdrop-blur-[6px] sm:items-start sm:p-4 sm:pt-[8vh]"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        className={cn(
          'gos-dialog gos-slab gos-brackets flex max-h-[94%] w-full flex-col border border-b-0 border-foreground/20 shadow-pop sm:block sm:max-h-none sm:border-b',
          width,
        )}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="flex shrink-0 items-start justify-between gap-4 px-5 pt-4">
          <div className="min-w-0">
            <h2 className="text-[17px] font-semibold tracking-tight text-foreground">{title}</h2>
            {description && <p className="mt-1 text-[13px] text-muted-foreground">{description}</p>}
          </div>
          <button type="button" onClick={onClose} className="-mr-1.5 grid h-9 w-9 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground sm:mr-0 sm:h-8 sm:w-8" aria-label="Close">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 py-4 sm:overflow-visible">{children}</div>
        {footer && (
          <div className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-border px-5 pb-[max(12px,env(safe-area-inset-bottom))] pt-3 sm:pb-3">{footer}</div>
        )}
      </div>
    </div>
  )
}

/** In-page tabs (the section tabs live in the top bar; these are for tabs within a page). */
export function Tabs<T extends string>({ tabs, value, onChange }: { tabs: { key: T; label: ReactNode }[]; value: T; onChange: (k: T) => void }) {
  return (
    <div className="flex gap-1 border-b border-border">
      {tabs.map((t) => (
        <button
          key={t.key}
          type="button"
          onClick={() => onChange(t.key)}
          className={cn(
            '-mb-px shrink-0 border-b-2 px-3 pb-2.5 pt-1 text-[13px] font-medium transition',
            value === t.key ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground',
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  )
}

export function Toggle({ checked, onChange, disabled, label }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; label?: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn('relative h-5 w-9 shrink-0 rounded-md border transition disabled:opacity-50', checked ? 'border-primary bg-primary' : 'border-foreground/20 bg-background')}
    >
      <span className={cn('absolute top-0.5 h-3.5 w-3.5 rounded-[1px] transition-all', checked ? 'left-[18px] bg-primary-foreground' : 'left-0.5 bg-muted-foreground/80')} />
    </button>
  )
}

export function Empty({ icon, title, children, action }: { icon?: ReactNode; title: ReactNode; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center gap-3 px-6 py-14 text-center">
      {icon && <div className="gos-brackets mb-1 grid h-12 w-12 place-items-center border border-border bg-background text-foreground/80">{icon}</div>}
      <p className="text-[16px] font-semibold tracking-tight text-foreground">{title}</p>
      {children && <div className="max-w-md text-[13px] text-muted-foreground">{children}</div>}
      {action}
    </div>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <Loader2 className={cn('h-5 w-5 animate-spin text-primary', className)} />
}

export function ErrorNote({ error }: { error: unknown }) {
  if (!error) return null
  return <p className="border border-l-2 border-border border-l-destructive bg-destructive/[0.07] px-3 py-2 text-[13px] text-destructive">{error instanceof Error ? error.message : String(error)}</p>
}

/** Greys, dark to light, each a small slab: [top, foot, initials]. None is white: that's the primary button's. */
const AVATAR = [
  ['#292929', '#1a1a1a', '#dedede'],
  ['#373737', '#252525', '#ebebeb'],
  ['#484848', '#333333', '#f4f4f4'],
  ['#5c5c5c', '#434343', '#ffffff'],
  ['#8a8a8a', '#6c6c6c', '#0a0a0a'],
  ['#a9a9a9', '#878787', '#0a0a0a'],
]

export function Avatar({ name, size = 36 }: { name: string; size?: number }) {
  const initials =
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || '?'
  let h = 0
  for (const ch of name) h = (h * 31 + ch.charCodeAt(0)) >>> 0
  const [top, foot, ink] = AVATAR[h % AVATAR.length]
  return (
    <span
      className="grid shrink-0 place-items-center rounded-md font-semibold tracking-tight"
      style={{ width: size, height: size, fontSize: size * 0.37, color: ink, background: `linear-gradient(160deg, ${top}, ${foot})`, boxShadow: 'inset 0 1px 0 rgb(255 255 255 / 0.14), inset 0 0 0 1px rgb(255 255 255 / 0.07)' }}
    >
      {/^\+?\d/.test(initials) ? '#' : initials}
    </span>
  )
}

export function timeAgo(iso: string | Date | null | undefined): string {
  if (!iso) return ''
  const ms = Date.now() - new Date(iso).getTime()
  if (ms < 60_000) return 'just now'
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ago`
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h ago`
  if (ms < 7 * 86_400_000) return `${Math.floor(ms / 86_400_000)}d ago`
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
}

export function fmtDateTime(iso: string | Date | null | undefined): string {
  if (!iso) return ''
  return new Date(iso).toLocaleString('en-US', { month: 'short', day: '2-digit', year: 'numeric', hour: 'numeric', minute: '2-digit' })
}

export function copyText(text: string) {
  void navigator.clipboard?.writeText(text)
}

/** A quiet table: hairline rows; the one under the pointer lights along its left edge (os.css). */
export function Table({ head, children, className }: { head: ReactNode[]; children: ReactNode; className?: string }) {
  return (
    <div className={cn('overflow-x-auto', className)}>
      <table className="w-full text-left text-[13px]">
        <thead>
          <tr className="border-b border-border">
            {head.map((h, i) => (
              <th key={i} className="whitespace-nowrap px-4 py-3 text-[12px] font-medium text-muted-foreground">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  )
}

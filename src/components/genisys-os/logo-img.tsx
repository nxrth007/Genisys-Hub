'use client'

import { useCallback, useState } from 'react'

/**
 * The business's logo on a page its customers see. A picture that won't load
 * leaves what the page shows without a logo (`instead`), never a broken-image
 * icon.
 */
export function LogoImg({ src, instead = null, ...img }: { src: string; alt: string; width?: number; height?: number; className?: string; style?: React.CSSProperties; instead?: React.ReactNode }) {
  const [dead, setDead] = useState<string | null>(null)
  // It can fail before React is listening: one that's finished with nothing in it is asked again.
  const check = useCallback(
    (el: HTMLImageElement | null) => {
      if (el?.complete && !el.naturalWidth) el.decode().catch(() => setDead(src))
    },
    [src],
  )
  if (dead === src) return <>{instead}</>
  // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text -- the client's own logo, at the address their profile has; alt is required above
  return <img ref={check} src={src} onError={() => setDead(src)} {...img} />
}

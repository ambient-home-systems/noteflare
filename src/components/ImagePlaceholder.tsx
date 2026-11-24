import { useEffect, useState } from 'react'
import { CloudAlert, HardDrive, ImageOff, LockKeyhole, Pause, Paperclip, Play, WifiOff, X, type LucideIcon } from 'lucide-react'
import { useI18n, type MessageKey } from '@/i18n'
import { ATTACHMENTS_GUIDE_URL } from '@/lib/links'
import { cipherNoise, prefersReducedMotion } from '@/lib/motion'
import { cn } from '@/lib/utils'

/**
 * Cipher text over an upload's preview, as at unlock: it thins out as the parts reach the server,
 * so the picture comes back through it. Still when the system asks for reduced motion.
 */
function CipherVeil({ progress }: { progress: number }) {
  const [text, setText] = useState(() => cipherNoise(220))
  useEffect(() => {
    if (prefersReducedMotion()) return
    const timer = window.setInterval(() => setText(cipherNoise(220)), 140)
    return () => window.clearInterval(timer)
  }, [])
  return (
    <span
      aria-hidden
      className="absolute inset-0 block overflow-hidden p-1 font-mono text-[9px] leading-[11px] break-all text-primary transition-opacity duration-300 select-none"
      style={{ opacity: 0.85 * (1 - progress) + 0.1 }}
    >
      {text}
    </span>
  )
}

export type ImageFailure = 'offline' | 'network' | 'deleted' | 'disabled' | 'undecryptable'

interface Props {
  state: 'loading' | 'uploading' | ImageFailure
  /** The image's name; shown in every failure state and under an upload. */
  alt?: string
  /** Reserve this ratio; 4:3 without them. */
  width?: number
  height?: number
  /** Uploading: object URL of the local file. */
  preview?: string
  /** Uploading: 0..1. */
  progress?: number
  onRetry?: () => void
  onCancel?: () => void
  /** Uploading: held between parts. */
  paused?: boolean
  onPauseToggle?: () => void
  /** Cover the parent box (a grid tile) instead of reserving a ratio. */
  fill?: boolean
}

const FAILURES: Record<ImageFailure, { icon: LucideIcon; message: MessageKey }> = {
  offline: { icon: WifiOff, message: 'att.offline' },
  network: { icon: CloudAlert, message: 'att.loadFailed' },
  deleted: { icon: ImageOff, message: 'att.deleted' },
  disabled: { icon: HardDrive, message: 'att.storageOff' },
  undecryptable: { icon: LockKeyhole, message: 'att.undecryptable' },
}

/**
 * The box shown instead of an image that is not (yet) on screen: loading, uploading or why it
 * failed. Only inline elements, so it can sit inside a Markdown paragraph.
 */
export function ImagePlaceholder({ state, alt, width, height, preview, progress = 0, onRetry, onCancel, paused = false, onPauseToggle, fill }: Props) {
  const { t } = useI18n()
  const uploading = state === 'uploading'
  const box = cn(
    'relative block overflow-hidden rounded-md bg-foreground/[0.07]',
    uploading && 'size-28',
    fill && !uploading && 'absolute inset-0 rounded-none',
  )
  const style =
    uploading || fill
      ? undefined
      : { aspectRatio: `${width ?? 4} / ${height ?? 3}`, width: `min(100%, ${width ? `${width}px` : '20rem'})` }

  if (state === 'loading')
    return (
      <span data-media className={cn(box, 'skeleton skeleton-flat')} style={style} role="status">
        <span className="sr-only">{t('att.loading')}</span>
      </span>
    )

  if (uploading) {
    const pct = Math.round(Math.min(1, Math.max(0, progress)) * 100)
    return (
      <span data-media className={box} style={style}>
        {preview ? (
          <img
            src={preview}
            alt=""
            draggable={false}
            className="absolute inset-0 size-full scale-110 object-cover transition-[filter] duration-300"
            style={{ filter: `blur(${Math.round(6 * (1 - progress))}px)` }}
          />
        ) : (
          <Paperclip className="absolute top-1/2 left-1/2 size-6 -translate-x-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden />
        )}
        {!paused && <CipherVeil progress={Math.min(1, Math.max(0, progress))} />}
        <span className="absolute top-1.5 left-1.5 max-w-[calc(100%-4.25rem)] truncate rounded bg-background/75 px-1 text-[11px] font-medium tabular-nums">{paused ? t('att.paused') : `${pct}%`}</span>
        {alt && (
          <span className="absolute inset-x-1.5 bottom-2.5 block truncate rounded bg-background/70 px-1 text-center text-xs">{alt}</span>
        )}
        <span
          className="absolute inset-x-0 bottom-0 block h-1 bg-foreground/15"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={pct}
          aria-label={t('att.uploading')}
        >
          <span className="block h-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
        </span>
        {onPauseToggle && (
          <button
            type="button"
            className="absolute top-1 right-8 grid size-6 place-items-center rounded-full bg-background/80 hover:bg-background"
            aria-label={paused ? t('att.resumeUpload') : t('att.pauseUpload')}
            aria-pressed={paused}
            onClick={(e) => {
              e.stopPropagation()
              onPauseToggle()
            }}
          >
            {paused ? <Play className="size-3 fill-current" aria-hidden /> : <Pause className="size-3 fill-current" aria-hidden />}
          </button>
        )}
        {onCancel && (
          <button
            type="button"
            className="absolute top-1 right-1 grid size-6 place-items-center rounded-full bg-background/80 hover:bg-background"
            aria-label={t('att.cancelUpload')}
            onClick={(e) => {
              e.stopPropagation()
              onCancel()
            }}
          >
            <X className="size-3.5" aria-hidden />
          </button>
        )}
      </span>
    )
  }

  const { icon: Icon, message } = FAILURES[state]
  return (
    <span data-media className={box} style={style}>
      <span className="absolute inset-0 flex flex-col items-center justify-center gap-1 p-2 text-center text-xs">
        <Icon className="size-5 shrink-0 text-muted-foreground" aria-hidden />
        <span>{t(message)}</span>
        {alt && <span className="max-w-full truncate text-muted-foreground">{alt}</span>}
        {state === 'network' && onRetry && (
          <button
            type="button"
            className="rounded-md bg-foreground/10 px-2 py-0.5 hover:bg-foreground/15"
            onClick={(e) => {
              e.stopPropagation()
              onRetry()
            }}
          >
            {t('att.retry')}
          </button>
        )}
        {state === 'disabled' && (
          <a
            href={ATTACHMENTS_GUIDE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="underline"
            onClick={(e) => e.stopPropagation()}
          >
            {t('att.storageOffHelp')}
          </a>
        )}
      </span>
    </span>
  )
}

import { useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import { useI18n } from '@/i18n'
import { clampSidebarWidth, readSidebarWidth, saveSidebarWidth, SIDEBAR_DEFAULT, SIDEBAR_MAX, SIDEBAR_MIN, sidebarWidthForKey } from '@/lib/desktopPrefs'
import { cn } from '@/lib/utils'

/**
 * The sidebar on wide screens, with a handle on its right edge that sets its width (12 to 26rem):
 * drag it, or focus it and use ←/→ (a rem at a time) and Home/End; a double-click goes back to 14rem.
 * The width is kept on this device. Hiding the sidebar (the header's first button) doesn't forget it.
 *
 * The width lives here, not in the notebook, so dragging redraws only this and what the new width
 * moves: the board's columns follow its own width (Masonry, and the list's container queries).
 */
export function ResizableSidebar({ top, children }: { top: number; children: ReactNode }) {
  const { t } = useI18n()
  const [width, setWidth] = useState(readSidebarWidth)
  const [dragging, setDragging] = useState(false)
  const drag = useRef<{ x: number; width: number; rem: number } | null>(null)

  /** While dragging, nothing on the page gets selected and the pointer stays the resize one, wherever it goes. */
  const lockPage = (on: boolean) => {
    const style = document.documentElement.style
    style.userSelect = on ? 'none' : ''
    style.cursor = on ? 'col-resize' : ''
  }
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.currentTarget.setPointerCapture(e.pointerId)
    const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    drag.current = { x: e.clientX, width, rem }
    setDragging(true)
    lockPage(true)
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d) return
    setWidth(clampSidebarWidth(d.width + (e.clientX - d.x) / d.rem))
  }
  const endDrag = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current) return
    drag.current = null
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId)
    setDragging(false)
    lockPage(false)
    setWidth((w) => saveSidebarWidth(w))
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const next = sidebarWidthForKey(width, e.key)
    if (next === null) return
    e.preventDefault()
    setWidth(saveSidebarWidth(next))
  }

  return (
    <div className="sticky hidden shrink-0 self-start lg:block" style={{ top, height: `calc(100dvh - ${top}px)`, width: `${width}rem` }}>
      <aside className="h-full overflow-y-auto overscroll-contain pt-6 pb-8">{children}</aside>
      {/* A 6px strip over the edge; its 1px line shows on hover, on focus and while dragging. */}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t('nav.resizeSidebar')}
        aria-valuenow={width}
        aria-valuemin={SIDEBAR_MIN}
        aria-valuemax={SIDEBAR_MAX}
        tabIndex={0}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag}
        onDoubleClick={() => setWidth(saveSidebarWidth(SIDEBAR_DEFAULT))}
        onKeyDown={onKeyDown}
        className="group absolute inset-y-0 -right-[3px] z-10 w-1.5 cursor-col-resize touch-none rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          aria-hidden
          className={cn(
            'absolute inset-y-0 left-1/2 w-px -translate-x-1/2 transition-colors duration-150',
            dragging ? 'bg-ring' : 'bg-transparent group-hover:bg-muted-foreground group-focus-visible:bg-ring',
          )}
        />
      </div>
    </div>
  )
}

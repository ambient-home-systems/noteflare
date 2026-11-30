/**
 * What can be done to a note, defined once: the editor's More menu, a card's actions and the touch
 * ⋯ menu all ask here which actions show, and in what order. The components draw them; this says
 * when each applies (read-only notebooks, the trash, Protected, the demo, bookmarks).
 */
export type NoteActionId = 'category' | 'remind' | 'move' | 'share' | 'copy' | 'copyLink' | 'pin' | 'archive' | 'trash' | 'restore' | 'deleteForever' | 'color' | 'history' | 'find' | 'saveTemplate' | 'export'

export interface ActionContext {
  /** In the trash: only Restore and Delete forever. */
  trashed: boolean
  /** A notebook you can only read: copy to your own notes, pin and archive for yourself. */
  readOnly: boolean
  /** Protected: never public, and no reminders (they'd ring while it's locked). */
  inProtected: boolean
  /** The demo build: no server for public links. */
  demo: boolean
  /** There's another notebook this note can move to (and it isn't a bookmark). */
  canMove: boolean
  /** The editor's More menu only: this note has a Version history (saved, a note, versions kept where it is). */
  history?: boolean
  /** A saved note (not a bookmark): it has an address, so Copy link to note applies. */
  link?: boolean
  /** The editor's More menu only: Find in note. */
  find?: boolean
  /** A template (docs/PLAN.md section 16): it's not on the board, so only its color and Move to trash apply. */
  template?: boolean
  /** The editor's More menu only: Save as template is offered (a note, where templates can be made). */
  saveTemplate?: boolean
  /** The editor's More menu only: Print, Download and Copy as (docs/PLAN.md section 18); viewers too, as they can read. */
  export?: boolean
}

/** Every action that applies, in menu order (the most used first, Move to trash last). */
export function noteActions(ctx: ActionContext): NoteActionId[] {
  if (ctx.trashed) return ctx.readOnly ? [] : ['restore', 'deleteForever']
  if (ctx.template) return ctx.readOnly ? [] : ['color', 'trash']
  const out: NoteActionId[] = []
  if (!ctx.readOnly) out.push('color', 'category')
  if (!ctx.inProtected && !ctx.readOnly) out.push('remind')
  if (!ctx.readOnly && ctx.canMove) out.push('move')
  if (!ctx.demo && !ctx.inProtected) out.push('share')
  out.push('copy')
  if (ctx.link) out.push('copyLink')
  out.push('pin', 'archive')
  if (!ctx.readOnly) out.push('trash')
  return out
}

/** The editor keeps Color on its toolbar; its More menu lists the rest that apply, Version history, and Find in note first. */
export function editorMoreActions(ctx: ActionContext): NoteActionId[] {
  const out = noteActions(ctx).filter((a) => a !== 'color')
  if (ctx.history && !ctx.trashed && !ctx.template) out.splice(out.indexOf('archive') + 1, 0, 'history')
  if (ctx.saveTemplate && !ctx.trashed && !ctx.template && !ctx.readOnly) out.splice(out.indexOf('copy') + 1, 0, 'saveTemplate')
  if (ctx.export && !ctx.trashed && !ctx.template) out.splice(out.indexOf('copy') + 1, 0, 'export')
  if (ctx.find && !ctx.trashed) out.unshift('find')
  return out
}

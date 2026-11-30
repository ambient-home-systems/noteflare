/**
 * Read-only links to one note: /s/<id>#<key>.
 *
 * The app encrypts a snapshot (title and body) with a fresh random key and uploads only
 * the ciphertext. The key travels in the URL fragment, which browsers never send to a
 * server. The page at /s/<id> and GET /api/share/<id> are the only public parts of a
 * deployment; the page is self-contained (no app code, no assets) so nothing else has
 * to be opened in Cloudflare Access.
 */
import type { SharedNote, ShareInfo } from '../shared/types'

export interface ShareRow {
  id: string
  note_id: string
  ciphertext: string
  iv: string
  expires_at: number | null
  created_at: number
  views: number
  last_view_at: number | null
  owner_key: string | null
}

export const toShareInfo = (r: Pick<ShareRow, 'id' | 'note_id' | 'expires_at' | 'created_at' | 'views' | 'last_view_at' | 'owner_key'>): ShareInfo => ({
  id: r.id,
  noteId: r.note_id,
  expiresAt: r.expires_at,
  createdAt: r.created_at,
  views: r.views ?? 0,
  lastViewAt: r.last_view_at ?? null,
  ...(r.owner_key && { ownerKey: r.owner_key }),
})

/** A note link was opened and decrypted: count it and log the visit. */
export async function countShareView(db: D1Database, id: string, visit: { country: string | null; browser: string | null }, now = Date.now()) {
  await db.prepare('UPDATE shares SET views = views + 1, last_view_at = ? WHERE id = ?').bind(now, id).run()
  await db.prepare('INSERT INTO share_events (share_id, kind, at, country, browser) VALUES (?, ?, ?, ?, ?)').bind(id, 'view', now, visit.country, visit.browser).run()
}

/** How long an expired link is kept, so its page can say it expired (and when) rather than "revoked". */
export const EXPIRED_KEPT_MS = 30 * 24 * 60 * 60 * 1000

/**
 * The shared ciphertext; `expired` (with its date) for a link past its date, kept 30 days for that;
 * null when the link is unknown or revoked, or its note is in the trash or gone.
 */
export async function publicShare(db: D1Database, id: string, now = Date.now()): Promise<{ note: SharedNote } | { expired: number } | null> {
  const row = await db
    .prepare(
      `SELECT s.ciphertext, s.iv, s.expires_at FROM shares s
       JOIN notes n ON n.user_id = s.user_id AND n.id = s.note_id
       WHERE s.id = ? AND n.trashed_at IS NULL`,
    )
    .bind(id)
    .first<Pick<ShareRow, 'ciphertext' | 'iv' | 'expires_at'>>()
  if (!row) return null
  if (row.expires_at !== null && row.expires_at <= now) return { expired: row.expires_at }
  return { note: { ciphertext: row.ciphertext, iv: row.iv, expiresAt: row.expires_at } }
}

/** Revoke every link to a note (it was trashed or deleted). */
export async function revokeNoteShares(db: D1Database, user: string, noteId: string) {
  await db.prepare('DELETE FROM shares WHERE user_id = ? AND note_id = ?').bind(user, noteId).run()
}

/**
 * Daily cron: remove links 30 days past their expiry (until then their page says when they expired),
 * and links whose note no longer exists (their visit log goes with purgeFileShares).
 */
export async function purgeShares(db: D1Database, now = Date.now()) {
  await db.prepare('DELETE FROM shares WHERE expires_at IS NOT NULL AND expires_at <= ?').bind(now - EXPIRED_KEPT_MS).run()
  await db
    .prepare('DELETE FROM shares WHERE NOT EXISTS (SELECT 1 FROM notes n WHERE n.user_id = shares.user_id AND n.id = shares.note_id)')
    .run()
}

/**
 * Security headers for a share page: only its own inline script and style, no referrer, no
 * framing. `media`: the file page shows a decrypted image or video, from a blob: URL only, and
 * may stream a large save through its own download worker.
 */
export function sharePageHeaders(nonce: string, opts: { media?: boolean } = {}): Record<string, string> {
  // The file page also registers its download worker (/f/sw.js) and starts a streamed save in a hidden frame.
  const media = opts.media ? "img-src blob:; media-src blob:; worker-src 'self'; frame-src 'self'" : "img-src 'none'"
  return {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; connect-src 'self'; ${media}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`,
    'Cache-Control': 'no-store',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'X-Robots-Tag': 'noindex, nofollow',
    'Cross-Origin-Opener-Policy': 'same-origin',
  }
}

const STRINGS = {
  en: {
    title: 'Shared note',
    loading: 'Decrypting…',
    gone: 'This link was revoked, or its note was deleted.',
    expired: 'This link expired on {date}.',
    noKey: 'This link is incomplete: the part after # is missing.',
    bad: "This note couldn't be decrypted. Check that you copied the whole link.",
    net: "Couldn't load the note. Try again in a moment.",
    foot: 'Shared from NoteFlare. Decrypted in your browser; the server only stores ciphertext.',
    image: "Image not shared",
    imagesOne: "1 image not included in this link.",
    imagesMany: "{n} images not included in this link.",
    contents: "Contents",
  },
  vi: {
    title: 'Ghi chú được chia sẻ',
    loading: 'Đang giải mã…',
    gone: 'Liên kết này đã bị thu hồi, hoặc ghi chú của nó đã bị xóa.',
    expired: 'Liên kết này đã hết hạn vào {date}.',
    noKey: 'Liên kết này bị thiếu phần sau dấu #.',
    bad: 'Không giải mã được ghi chú. Hãy kiểm tra bạn đã sao chép đủ cả liên kết.',
    net: 'Không tải được ghi chú. Thử lại sau giây lát.',
    foot: 'Chia sẻ từ NoteFlare. Giải mã ngay trong trình duyệt của bạn; máy chủ chỉ lưu ciphertext.',
    image: "Hình ảnh không được chia sẻ",
    imagesOne: "1 hình ảnh không có trong liên kết này.",
    imagesMany: "{n} hình ảnh không có trong liên kết này.",
    contents: "Mục lục",
  },
  es: {
    title: 'Nota compartida',
    loading: 'Descifrando…',
    gone: 'Este enlace se revocó o su nota se eliminó.',
    expired: 'Este enlace caducó el {date}.',
    noKey: 'Este enlace está incompleto: falta la parte después de #.',
    bad: 'No se pudo descifrar esta nota. Comprueba que copiaste el enlace completo.',
    net: 'No se pudo cargar la nota. Inténtalo de nuevo en un momento.',
    foot: 'Compartida desde NoteFlare. Se descifra en tu navegador; el servidor solo guarda texto cifrado.',
    image: "Imagen no compartida",
    imagesOne: "1 imagen no incluida en este enlace.",
    imagesMany: "{n} imágenes no incluidas en este enlace.",
    contents: "Índice",
  },
  fr: {
    title: 'Note partagée',
    loading: 'Déchiffrement…',
    gone: 'Ce lien a été révoqué, ou sa note a été supprimée.',
    expired: 'Ce lien a expiré le {date}.',
    noKey: 'Ce lien est incomplet : il manque la partie après #.',
    bad: 'Impossible de déchiffrer cette note. Vérifiez que vous avez copié le lien en entier.',
    net: 'Impossible de charger la note. Réessayez dans un instant.',
    foot: 'Partagée depuis NoteFlare. Déchiffrée dans votre navigateur ; le serveur ne stocke que du texte chiffré.',
    image: "Image non partagée",
    imagesOne: "1 image non incluse dans ce lien.",
    imagesMany: "{n} images non incluses dans ce lien.",
    contents: "Sommaire",
  },
  de: {
    title: 'Geteilte Notiz',
    loading: 'Wird entschlüsselt…',
    gone: 'Dieser Link wurde widerrufen oder seine Notiz gelöscht.',
    expired: 'Dieser Link ist am {date} abgelaufen.',
    noKey: 'Dieser Link ist unvollständig: Der Teil nach # fehlt.',
    bad: 'Diese Notiz ließ sich nicht entschlüsseln. Prüfe, ob du den ganzen Link kopiert hast.',
    net: 'Die Notiz konnte nicht geladen werden. Versuche es gleich noch einmal.',
    foot: 'Geteilt aus NoteFlare. Entschlüsselt in deinem Browser; der Server speichert nur Chiffretext.',
    image: "Bild nicht geteilt",
    imagesOne: "1 Bild ist in diesem Link nicht enthalten.",
    imagesMany: "{n} Bilder sind in diesem Link nicht enthalten.",
    contents: "Inhalt",
  },
  pt: {
    title: 'Nota compartilhada',
    loading: 'Descriptografando…',
    gone: 'Este link foi revogado ou a nota dele foi excluída.',
    expired: 'Este link expirou em {date}.',
    noKey: 'Este link está incompleto: falta a parte depois do #.',
    bad: 'Não foi possível descriptografar esta nota. Verifique se você copiou o link inteiro.',
    net: 'Não foi possível carregar a nota. Tente de novo em instantes.',
    foot: 'Compartilhada pelo NoteFlare. Descriptografada no seu navegador; o servidor só guarda texto cifrado.',
    image: "Imagem não compartilhada",
    imagesOne: "1 imagem não incluída neste link.",
    imagesMany: "{n} imagens não incluídas neste link.",
    contents: "Sumário",
  },
}

/**
 * The share page. The note's Markdown is shown formatted by /s/markdown.js (src/share/renderMarkdown.ts),
 * which builds the page from an allowlist of elements with textContent, never innerHTML, so a note
 * can't inject markup. If that script didn't load, the note shows as plain text (textContent).
 * A note with three or more headings starts with a folded Contents list (the page passes its
 * `contents` label; an older cached script ignores it). Its entries are buttons: one delegated
 * listener scrolls to the heading and never touches the address, whose part after # is the key.
 * The decryption mirrors src/lib/share.ts: AES-256-GCM, AAD "share:<id>", JSON {title, body}.
 */
export function sharePage(nonce: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>NoteFlare</title>
<style nonce="${nonce}">
  :root { color-scheme: light dark; --bg: #faf8f4; --fg: #22201c; --muted: #77716a; --card: #fff; --line: #e7e2da; --link: #a54200; --code: rgb(28 27 26 / 0.06); }
  @media (prefers-color-scheme: dark) { :root { --bg: #161513; --fg: #ece8e1; --muted: #9a948b; --card: #201f1c; --line: #34312c; --link: #fbad41; --code: rgb(237 235 232 / 0.08); } }
  body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.6 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 720px; margin: 0 auto; padding: 48px 20px; }
  article { background: var(--card); border: 1px solid var(--line); border-radius: 16px; padding: 24px 28px; }
  h1 { font-size: 1.5rem; line-height: 1.3; margin: 0 0 12px; overflow-wrap: anywhere; }
  #body { overflow-wrap: anywhere; margin: 0; }
  #body:not(.md) { white-space: pre-wrap; }
  .md > :first-child { margin-top: 0; }
  .md > :last-child { margin-bottom: 0; }
  .md p, .md ul, .md ol, .md pre, .md blockquote, .md .table { margin: 0 0 0.75em; }
  .md h2, .md h3, .md h4 { line-height: 1.3; margin: 1.1em 0 0.4em; }
  .md h2 { font-size: 1.3rem; } .md h3 { font-size: 1.15rem; } .md h4 { font-size: 1rem; }
  .md ul, .md ol { padding-left: 1.4em; }
  .md li + li { margin-top: 0.15em; }
  .md li > ul, .md li > ol { margin: 0.15em 0 0; }
  .md li.task { list-style: none; margin-left: -1.4em; }
  .md a { color: var(--link); text-underline-offset: 2px; }
  .md code { font: 0.875em/1.5 ui-monospace, "SF Mono", Menlo, Consolas, monospace; background: var(--code); border-radius: 4px; padding: 0.1em 0.3em; }
  .md pre { background: var(--code); border-radius: 8px; padding: 0.75em 1em; overflow-x: auto; }
  .md pre code { background: none; padding: 0; white-space: pre; }
  .md blockquote { border-left: 3px solid var(--line); padding-left: 0.9em; color: var(--muted); }
  .md hr { border: 0; border-top: 1px solid var(--line); margin: 1.25em 0; }
  .md .table { overflow-x: auto; }
  .md table { border-collapse: collapse; font-size: 0.95em; }
  .md th, .md td { border: 1px solid var(--line); padding: 0.35em 0.7em; text-align: left; vertical-align: top; }
  .md th { background: var(--code); font-weight: 600; }
  .md .align-center { text-align: center; } .md .align-right { text-align: right; }
  .md .img { color: var(--muted); font-style: italic; }
  .md p.img { margin-top: 1em; font-size: 0.9rem; }
  .md .toc { margin: 0 0 1em; border: 1px solid var(--line); border-radius: 10px; padding: 0.5em 0.9em; }
  .md .toc summary { cursor: pointer; font-weight: 600; }
  .md .toc ul { list-style: none; margin: 0.4em 0 0.2em; padding: 0; }
  .md .toc li { margin: 0; }
  .md .toc li.d1 { padding-left: 1.1em; } .md .toc li.d2 { padding-left: 2.2em; }
  .md .toc button { font: inherit; color: var(--link); background: none; border: 0; margin: 0; padding: 0.2em 0; text-align: left; cursor: pointer; overflow-wrap: anywhere; }
  .md .toc button:hover { text-decoration: underline; }
  .md .toc button:focus-visible, .md .toc summary:focus-visible { outline: 2px solid var(--link); outline-offset: 2px; border-radius: 4px; }
  @media (pointer: coarse) { .md .toc button { min-height: 44px; } }
  .md h2, .md h3, .md h4 { scroll-margin-top: 12px; }
  #status { color: var(--muted); }
  footer { color: var(--muted); font-size: 0.85rem; margin-top: 20px; text-align: center; }
</style>
</head>
<body>
<main>
  <article><h1 id="title"></h1><p id="status"></p><div id="body"></div></article>
  <footer id="foot"></footer>
</main>
<script nonce="${nonce}" src="/s/markdown.js"></script>
<script nonce="${nonce}">
(async () => {
  const S = ${JSON.stringify(STRINGS)};
  const lang = (navigator.language || 'en').slice(0, 2).toLowerCase();
  const t = S[lang] || S.en;
  document.documentElement.lang = S[lang] ? lang : 'en';
  const $ = (id) => document.getElementById(id);
  $('foot').textContent = t.foot;
  $('status').textContent = t.loading;
  const fail = (msg) => { $('status').textContent = msg; };
  const b64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
  const id = location.pathname.split('/')[2] || '';
  const key = location.hash.slice(1);
  if (!/^(?:[A-Za-z0-9_-]{11}|[A-Za-z0-9_-]{22})$/.test(id)) return fail(t.gone);
  if (!/^(?:[A-Za-z0-9_-]{22}|[A-Za-z0-9_-]{43})$/.test(key)) return fail(t.noKey);
  let res;
  try { res = await fetch('/api/share/' + id, { cache: 'no-store', credentials: 'omit' }); } catch { return fail(t.net); }
  if (res.status === 404) return fail(t.gone);
  // Past its date: say when, in the reader's language.
  if (res.status === 410) {
    const info = await res.json().catch(() => null);
    const at = info && Number.isSafeInteger(info.expiresAt) ? info.expiresAt : null;
    let date = '';
    try { date = at ? new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: 'long' }).format(at) : ''; } catch {}
    return fail(date ? t.expired.replace('{date}', date) : t.gone);
  }
  if (!res.ok) return fail(t.net);
  try {
    const data = await res.json();
    const k = await crypto.subtle.importKey('raw', b64(key), 'AES-GCM', false, ['decrypt']);
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(data.iv), additionalData: new TextEncoder().encode('share:' + id) }, k, b64(data.ciphertext));
    const note = JSON.parse(new TextDecoder().decode(pt));
    const title = typeof note.title === 'string' ? note.title : '';
    $('title').textContent = title || t.title;
    document.title = (title || t.title) + ' · NoteFlare';
    const body = typeof note.body === 'string' ? note.body : '';
    let formatted = false;
    if (typeof window.noteflareMarkdown === 'function') {
      try { $('body').replaceChildren(window.noteflareMarkdown(body, { image: t.image, imagesOne: t.imagesOne, imagesMany: t.imagesMany, contents: t.contents })); $('body').className = 'md'; formatted = true; } catch {}
    }
    if (!formatted) $('body').textContent = body;
    $('status').remove();
    // Contents: an entry scrolls to its heading. Never through the address: the part after # is the key.
    $('body').addEventListener('click', (e) => {
      const b = e.target && e.target.closest ? e.target.closest('button[data-h]') : null;
      if (!b) return;
      const h = $('body').querySelectorAll(':scope > h2, :scope > h3, :scope > h4')[Number(b.getAttribute('data-h'))];
      if (!h) return;
      h.setAttribute('tabindex', '-1');
      h.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
      h.focus({ preventScroll: true });
    });
  } catch { fail(t.bad); }
})();
</script>
</body>
</html>`
}

/**
 * Read-only links to one note: /s/<id>#<key>.
 *
 * The app encrypts a snapshot (title and body) with a fresh random key and uploads only
 * the ciphertext. The key travels in the URL fragment, which browsers never send to a
 * server. The page at /s/<id> and GET /api/share/<id> are the only public parts of a
 * deployment; the page is self-contained (no app code, no assets) so nothing else has
 * to be opened in Cloudflare Access.
 */
import { MAX_SHARE_FILE_BYTES, MAX_SHARE_FILES, type ShareKdf, type SharedNote, type ShareInfo } from '../shared/types'
import { maxEncryptedSize, objectKey } from './files'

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
  /** JSON ShareKdf for a password link (19c). */
  kdf?: string | null
  /** The password under the owner's data key (19b). */
  owner_password?: string | null
  /** When Update link last replaced the snapshot (19f). */
  updated_at?: number | null
  /** How many pictures the link shows (19g), counted from share_files. */
  files?: number | null
}

/** What the owner's list shows of a link (no ciphertext). */
export const SHARE_COLUMNS =
  'id, note_id, expires_at, created_at, views, last_view_at, owner_key, kdf, owner_password, updated_at, (SELECT COUNT(*) FROM share_files f WHERE f.share_id = shares.id) AS files'

export const toShareInfo = (r: Pick<ShareRow, 'id' | 'note_id' | 'expires_at' | 'created_at' | 'views' | 'last_view_at' | 'owner_key' | 'kdf' | 'owner_password' | 'updated_at' | 'files'>): ShareInfo => ({
  id: r.id,
  noteId: r.note_id,
  expiresAt: r.expires_at,
  createdAt: r.created_at,
  views: r.views ?? 0,
  lastViewAt: r.last_view_at ?? null,
  ...(r.owner_key && { ownerKey: r.owner_key }),
  ...(r.kdf && { kdf: JSON.parse(r.kdf) as ShareKdf }),
  ...(r.owner_password && { ownerPassword: r.owner_password }),
  ...(r.updated_at && { updatedAt: r.updated_at }),
  ...(r.files && { files: r.files }),
})

const FILE_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/**
 * The pictures a note link may show (19g), checked: at most MAX_SHARE_FILES distinct ids, each a
 * complete stored file of this user in the chunked format, and no larger than MAX_SHARE_FILE_BYTES.
 * Null when the list is malformed or names a file that isn't one.
 */
export async function checkShareFiles(bucket: R2Bucket | undefined, user: string, files: unknown): Promise<string[] | null> {
  if (files === undefined) return []
  if (!Array.isArray(files) || files.length > MAX_SHARE_FILES) return null
  const ids = files.map((f) => (typeof f === 'string' ? f.toLowerCase() : ''))
  if (ids.some((id) => !FILE_ID_RE.test(id)) || new Set(ids).size !== ids.length) return null
  if (!ids.length) return []
  if (!bucket) return null
  const heads = await Promise.all(ids.map((id) => bucket.head(objectKey(user, id))))
  if (heads.some((h) => !h?.customMetadata?.key || !h.customMetadata.header || h.size > maxEncryptedSize(MAX_SHARE_FILE_BYTES))) return null
  return ids
}

/** Set which stored pictures a link may show (replacing any it had). */
export async function setShareFiles(db: D1Database, shareId: string, files: string[]) {
  await db.batch([
    db.prepare('DELETE FROM share_files WHERE share_id = ?').bind(shareId),
    ...files.map((f) => db.prepare('INSERT INTO share_files (share_id, file_id) VALUES (?, ?)').bind(shareId, f)),
  ])
}

/**
 * GET /api/share/:id/files/:fileId: one picture of a live note link, still encrypted, with its
 * encrypted header. Only a file the link lists, only while the link works (not revoked, not past its
 * date, its note not in the trash). The page decrypts it with the key inside the snapshot.
 */
export async function shareFile(db: D1Database, bucket: R2Bucket | undefined, id: string, fileId: string, now = Date.now()): Promise<Response | null> {
  if (!bucket || !FILE_ID_RE.test(fileId)) return null
  const row = await db
    .prepare(
      `SELECT s.user_id FROM shares s
       JOIN share_files f ON f.share_id = s.id
       JOIN notes n ON n.user_id = s.user_id AND n.id = s.note_id
       WHERE s.id = ? AND f.file_id = ? AND n.trashed_at IS NULL AND (s.expires_at IS NULL OR s.expires_at > ?)`,
    )
    .bind(id, fileId, now)
    .first<{ user_id: string }>()
  if (!row) return null
  const object = await bucket.get(objectKey(row.user_id, fileId))
  if (!object || !('body' in object) || !object.customMetadata?.header) return null
  return new Response(object.body, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(object.size),
      'X-File-Header': object.customMetadata.header,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  })
}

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
      `SELECT s.ciphertext, s.iv, s.expires_at, s.kdf FROM shares s
       JOIN notes n ON n.user_id = s.user_id AND n.id = s.note_id
       WHERE s.id = ? AND n.trashed_at IS NULL`,
    )
    .bind(id)
    .first<Pick<ShareRow, 'ciphertext' | 'iv' | 'expires_at' | 'kdf'>>()
  if (!row) return null
  if (row.expires_at !== null && row.expires_at <= now) return { expired: row.expires_at }
  return { note: { ciphertext: row.ciphertext, iv: row.iv, expiresAt: row.expires_at, ...(row.kdf && { kdf: JSON.parse(row.kdf) as ShareKdf }) } }
}

/** Revoke every link to a note (it was trashed or deleted). */
export async function revokeNoteShares(db: D1Database, user: string, noteId: string) {
  await db.prepare('DELETE FROM shares WHERE user_id = ? AND note_id = ?').bind(user, noteId).run()
  // Their pictures stop at once (the public route checks the link too); the rows go with the purge.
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
  await db.prepare('DELETE FROM share_files WHERE share_id NOT IN (SELECT id FROM shares)').run()
}

/**
 * Security headers for a share page: only its own inline script and style, no referrer, no
 * framing. `media`: the file page shows a decrypted image or video, from a blob: URL only, and
 * may stream a large save through its own download worker.
 */
export function sharePageHeaders(nonce: string, opts: { media?: boolean } = {}): Record<string, string> {
  // The file page also registers its download worker (/f/sw.js) and starts a streamed save in a hidden frame.
  // The note page shows the pictures a link shares (19g), decrypted into blob: addresses; nothing else.
  const media = opts.media ? "img-src blob:; media-src blob:; worker-src 'self'; frame-src 'self'" : 'img-src blob:'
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
    sharedOn: "Shared on {date}",
    locked: "This note is protected with a password.",
    password: "Password",
    open: "Open",
    opening: "Opening…",
    wrong: "That password doesn't open this note.",
    picture: "Loading picture…",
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
    sharedOn: "Chia sẻ ngày {date}",
    locked: "Ghi chú này được bảo vệ bằng mật khẩu.",
    password: "Mật khẩu",
    open: "Mở",
    opening: "Đang mở…",
    wrong: "Mật khẩu này không mở được ghi chú.",
    picture: "Đang tải hình ảnh…",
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
    sharedOn: "Compartida el {date}",
    locked: "Esta nota está protegida con contraseña.",
    password: "Contraseña",
    open: "Abrir",
    opening: "Abriendo…",
    wrong: "Esa contraseña no abre esta nota.",
    picture: "Cargando imagen…",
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
    sharedOn: "Partagée le {date}",
    locked: "Cette note est protégée par un mot de passe.",
    password: "Mot de passe",
    open: "Ouvrir",
    opening: "Ouverture…",
    wrong: "Ce mot de passe n’ouvre pas cette note.",
    picture: "Chargement de l’image…",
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
    sharedOn: "Geteilt am {date}",
    locked: "Diese Notiz ist mit einem Passwort geschützt.",
    password: "Passwort",
    open: "Öffnen",
    opening: "Wird geöffnet…",
    wrong: "Mit diesem Passwort lässt sich die Notiz nicht öffnen.",
    picture: "Bild wird geladen…",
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
    sharedOn: "Compartilhada em {date}",
    locked: "Esta nota é protegida por senha.",
    password: "Senha",
    open: "Abrir",
    opening: "Abrindo…",
    wrong: "Essa senha não abre esta nota.",
    picture: "Carregando imagem…",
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
  #status, #when { color: var(--muted); }
  #when { font-size: 0.85rem; margin: -6px 0 12px; }
  .md img.pic { display: block; max-width: 100%; height: auto; border-radius: 8px; margin: 0.5em 0; }
  .md span.pic { display: block; padding: 0.6em 0; }
  form#pw { display: grid; gap: 8px; max-width: 320px; }
  form#pw[hidden] { display: none; }
  form#pw input { font: inherit; padding: 8px 10px; border: 1px solid var(--line); border-radius: 8px; background: var(--bg); color: var(--fg); }
  form#pw button { font: inherit; font-weight: 600; padding: 8px 12px; border: 0; border-radius: 8px; background: var(--link); color: var(--card); cursor: pointer; }
  form#pw button:disabled { opacity: 0.6; }
  #pwerr { color: var(--link); margin: 0; min-height: 1.2em; }
  footer { color: var(--muted); font-size: 0.85rem; margin-top: 20px; text-align: center; }
</style>
</head>
<body>
<main>
  <article><h1 id="title"></h1><p id="when" hidden></p><p id="status"></p>
    <form id="pw" hidden><label id="pwlabel" for="pwi"></label><input id="pwi" type="password" autocomplete="off" required><button id="pwgo" type="submit"></button><p id="pwerr" role="alert"></p></form>
    <div id="body"></div></article>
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
  const frag = location.hash.slice(1);
  if (!/^(?:[A-Za-z0-9_-]{11}|[A-Za-z0-9_-]{22})$/.test(id)) return fail(t.gone);
  const enc = (s) => new TextEncoder().encode(s);
  const longDate = (ms) => { try { return new Intl.DateTimeFormat(document.documentElement.lang, { dateStyle: 'long' }).format(ms); } catch { return ''; } };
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
  let data;
  try { data = await res.json(); } catch { return fail(t.net); }
  const open = async (k) => JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64(data.iv), additionalData: enc('share:' + id) }, k, b64(data.ciphertext))));
  let note;
  const kdf = data.kdf;
  if (kdf) {
    // A password link carries no key: the key is made from the password, here, as the app made it.
    if (kdf.name !== 'PBKDF2-SHA256' || !Number.isInteger(kdf.iterations) || kdf.iterations < 100000 || kdf.iterations > 10000000 || typeof kdf.salt !== 'string') return fail(t.bad);
    $('status').textContent = t.locked;
    $('pwlabel').textContent = t.password;
    $('pwgo').textContent = t.open;
    $('pw').hidden = false;
    $('pwi').focus();
    note = await new Promise((resolve) => {
      $('pw').addEventListener('submit', async (e) => {
        e.preventDefault();
        $('pwgo').disabled = true;
        $('pwerr').textContent = t.opening;
        try {
          const base = await crypto.subtle.importKey('raw', enc($('pwi').value.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
          const k = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: b64(kdf.salt), iterations: kdf.iterations }, base, { name: 'AES-GCM', length: 128 }, false, ['decrypt']);
          const opened = await open(k);
          $('pw').remove();
          resolve(opened);
        } catch { $('pwerr').textContent = t.wrong; $('pwgo').disabled = false; $('pwi').select(); }
      });
    });
    $('status').textContent = t.loading;
  } else {
    if (!/^(?:[A-Za-z0-9_-]{22}|[A-Za-z0-9_-]{43})$/.test(frag)) return fail(t.noKey);
    try { note = await open(await crypto.subtle.importKey('raw', b64(frag), 'AES-GCM', false, ['decrypt'])); } catch { return fail(t.bad); }
  }
  try {
    const title = typeof note.title === 'string' ? note.title : '';
    $('title').textContent = title || t.title;
    document.title = (title || t.title) + ' · NoteFlare';
    // When the snapshot was taken: a link shows the note as it was then, not as it is now.
    if (Number.isSafeInteger(note.sharedAt) && longDate(note.sharedAt)) { $('when').textContent = t.sharedOn.replace('{date}', longDate(note.sharedAt)); $('when').hidden = false; }
    const body = typeof note.body === 'string' ? note.body : '';
    const files = note.files && typeof note.files === 'object' ? note.files : {};
    let formatted = false;
    if (typeof window.noteflareMarkdown === 'function') {
      try { $('body').replaceChildren(window.noteflareMarkdown(body, { image: t.image, imagesOne: t.imagesOne, imagesMany: t.imagesMany, contents: t.contents, shared: Object.keys(files), loading: t.picture })); $('body').className = 'md'; formatted = true; } catch {}
    }
    if (!formatted) $('body').textContent = body;
    $('status').remove();
    void showPictures(files);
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

  // Pictures the link shares (19g): the file's ciphertext and encrypted header from this server, its
  // key from the snapshot. Pictures only, at most 25 MB; anything else keeps its placeholder.
  async function showPictures(files) {
    const TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'];
    for (const span of Array.from(document.querySelectorAll('#body span.pic[data-file]'))) {
      const fid = span.getAttribute('data-file');
      if (!/^[0-9a-f-]{36}$/.test(fid) || typeof files[fid] !== 'string') continue;
      try {
        const r = await fetch('/api/share/' + id + '/files/' + fid, { cache: 'no-store', credentials: 'omit' });
        if (!r.ok) throw new Error('fetch');
        const fileKey = await crypto.subtle.importKey('raw', b64(files[fid]), 'AES-GCM', false, ['decrypt']);
        const hn = new Uint8Array(12); hn[3] = 1;
        const h = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: hn, additionalData: enc('file:' + fid + ':header') }, fileKey, b64(r.headers.get('X-File-Header') || ''))));
        if (!TYPES.includes(h.type) || !Number.isSafeInteger(h.size) || h.size > 26214400 || !Number.isSafeInteger(h.chunk) || h.chunk < 1) throw new Error('header');
        const data = new Uint8Array(await r.arrayBuffer());
        const count = Math.max(1, Math.ceil(h.size / h.chunk));
        const parts = [];
        for (let n = 0, at = 0; n < count; n++) {
          const len = (n < count - 1 ? h.chunk : h.size - h.chunk * (count - 1)) + 16;
          const iv = new Uint8Array(12); new DataView(iv.buffer).setBigUint64(4, BigInt(n));
          parts.push(new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc('file:' + fid + ':' + n + ':' + (n === count - 1 ? 1 : 0)) }, fileKey, data.subarray(at, at + len))));
          at += len;
        }
        const img = document.createElement('img');
        img.className = 'pic';
        img.alt = span.textContent === t.picture ? '' : span.textContent;
        img.src = URL.createObjectURL(new Blob(parts, { type: h.type }));
        span.replaceWith(img);
      } catch { span.className = 'img'; span.textContent = t.image; }
    }
  }
})();
</script>
</body>
</html>`
}

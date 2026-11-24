/**
 * The page behind a file link: /f/<id>#<key>, or /f/<id> with a password. Self-contained, like
 * the note share page: one inline script and style under a nonce CSP, no app code, no assets.
 *
 * It mirrors packages/client/src/fileCrypto.ts and src/lib/fileShare.ts:
 * - the link key is the #fragment (16 bytes, base64url), or PBKDF2-SHA256 over the password;
 * - it unwraps the file key (AAD "fileshare:<id>"), then decrypts the file's header and, on
 *   Download, the file chunk by chunk as it arrives;
 * - a wrong key or password fails before anything is counted.
 *
 * Only images and videos are ever shown (from a blob: URL); everything else is only saved.
 * All text goes in with textContent.
 */

const STRINGS = {
  en: {
    title: 'Shared file',
    loading: 'Decrypting…',
    gone: 'This link was revoked, or the file was deleted.',
    expired: 'This link has expired.',
    usedUp: 'This link has reached its download limit.',
    noKey: 'This link is incomplete: the part after # is missing.',
    bad: "This file couldn't be decrypted. Check that you copied the whole link.",
    net: "Couldn't load the file. Try again in a moment.",
    busy: 'Too many requests. Try again in a minute.',
    locked: 'This file is protected with a password.',
    password: 'Password',
    open: 'Open',
    wrong: "That password isn't right.",
    download: 'Download',
    progress: 'Downloading and decrypting… {pct}%',
    done: 'Downloaded.',
    expires: 'Link expires {date}',
    left: 'Downloads left: {n}',
    message: 'Message',
    foot: 'Shared from NoteFlare. Decrypted in your browser; the server only stores ciphertext.',
  },
  vi: {
    title: 'Tệp được chia sẻ',
    loading: 'Đang giải mã…',
    gone: 'Liên kết đã bị thu hồi, hoặc tệp đã bị xóa.',
    expired: 'Liên kết này đã hết hạn.',
    usedUp: 'Liên kết này đã hết lượt tải xuống.',
    noKey: 'Liên kết này bị thiếu phần sau dấu #.',
    bad: 'Không giải mã được tệp. Hãy kiểm tra bạn đã sao chép đủ cả liên kết.',
    net: 'Không tải được tệp. Thử lại sau giây lát.',
    busy: 'Quá nhiều yêu cầu. Thử lại sau một phút.',
    locked: 'Tệp này được bảo vệ bằng mật khẩu.',
    password: 'Mật khẩu',
    open: 'Mở',
    wrong: 'Mật khẩu không đúng.',
    download: 'Tải xuống',
    progress: 'Đang tải và giải mã… {pct}%',
    done: 'Đã tải xuống.',
    expires: 'Liên kết hết hạn {date}',
    left: 'Lượt tải còn lại: {n}',
    message: 'Lời nhắn',
    foot: 'Chia sẻ từ NoteFlare. Giải mã ngay trong trình duyệt của bạn; máy chủ chỉ lưu ciphertext.',
  },
  es: {
    title: 'Archivo compartido',
    loading: 'Descifrando…',
    gone: 'Este enlace se revocó o el archivo se borró.',
    expired: 'Este enlace ha caducado.',
    usedUp: 'Este enlace llegó a su límite de descargas.',
    noKey: 'Este enlace está incompleto: falta la parte después de #.',
    bad: 'No se pudo descifrar este archivo. Comprueba que copiaste el enlace completo.',
    net: 'No se pudo cargar el archivo. Inténtalo de nuevo en un momento.',
    busy: 'Demasiadas solicitudes. Inténtalo en un minuto.',
    locked: 'Este archivo está protegido con una contraseña.',
    password: 'Contraseña',
    open: 'Abrir',
    wrong: 'Esa contraseña no es correcta.',
    download: 'Descargar',
    progress: 'Descargando y descifrando… {pct}%',
    done: 'Descargado.',
    expires: 'El enlace caduca el {date}',
    left: 'Descargas restantes: {n}',
    message: 'Mensaje',
    foot: 'Compartido desde NoteFlare. Se descifra en tu navegador; el servidor solo guarda texto cifrado.',
  },
  fr: {
    title: 'Fichier partagé',
    loading: 'Déchiffrement…',
    gone: 'Ce lien a été révoqué, ou le fichier supprimé.',
    expired: 'Ce lien a expiré.',
    usedUp: 'Ce lien a atteint sa limite de téléchargements.',
    noKey: 'Ce lien est incomplet : il manque la partie après #.',
    bad: 'Impossible de déchiffrer ce fichier. Vérifiez que vous avez copié le lien en entier.',
    net: 'Impossible de charger le fichier. Réessayez dans un instant.',
    busy: 'Trop de requêtes. Réessayez dans une minute.',
    locked: 'Ce fichier est protégé par un mot de passe.',
    password: 'Mot de passe',
    open: 'Ouvrir',
    wrong: 'Ce mot de passe est incorrect.',
    download: 'Télécharger',
    progress: 'Téléchargement et déchiffrement… {pct} %',
    done: 'Téléchargé.',
    expires: 'Le lien expire le {date}',
    left: 'Téléchargements restants : {n}',
    message: 'Message',
    foot: 'Partagé depuis NoteFlare. Déchiffré dans votre navigateur ; le serveur ne stocke que du texte chiffré.',
  },
  de: {
    title: 'Geteilte Datei',
    loading: 'Wird entschlüsselt…',
    gone: 'Dieser Link wurde widerrufen oder die Datei gelöscht.',
    expired: 'Dieser Link ist abgelaufen.',
    usedUp: 'Dieser Link hat sein Download-Limit erreicht.',
    noKey: 'Dieser Link ist unvollständig: Der Teil nach # fehlt.',
    bad: 'Diese Datei ließ sich nicht entschlüsseln. Prüfe, ob du den ganzen Link kopiert hast.',
    net: 'Die Datei konnte nicht geladen werden. Versuche es gleich noch einmal.',
    busy: 'Zu viele Anfragen. Versuche es in einer Minute erneut.',
    locked: 'Diese Datei ist mit einem Passwort geschützt.',
    password: 'Passwort',
    open: 'Öffnen',
    wrong: 'Das Passwort stimmt nicht.',
    download: 'Herunterladen',
    progress: 'Wird heruntergeladen und entschlüsselt… {pct} %',
    done: 'Heruntergeladen.',
    expires: 'Link läuft ab am {date}',
    left: 'Verbleibende Downloads: {n}',
    message: 'Nachricht',
    foot: 'Geteilt aus NoteFlare. Entschlüsselt in deinem Browser; der Server speichert nur Chiffretext.',
  },
  pt: {
    title: 'Arquivo compartilhado',
    loading: 'Descriptografando…',
    gone: 'Este link foi revogado, ou o arquivo foi apagado.',
    expired: 'Este link expirou.',
    usedUp: 'Este link atingiu o limite de downloads.',
    noKey: 'Este link está incompleto: falta a parte depois do #.',
    bad: 'Não foi possível descriptografar este arquivo. Verifique se você copiou o link inteiro.',
    net: 'Não foi possível carregar o arquivo. Tente de novo em instantes.',
    busy: 'Muitas solicitações. Tente de novo em um minuto.',
    locked: 'Este arquivo está protegido por senha.',
    password: 'Senha',
    open: 'Abrir',
    wrong: 'Essa senha não está certa.',
    download: 'Baixar',
    progress: 'Baixando e descriptografando… {pct}%',
    done: 'Baixado.',
    expires: 'O link expira em {date}',
    left: 'Downloads restantes: {n}',
    message: 'Mensagem',
    foot: 'Compartilhado pelo NoteFlare. Descriptografado no seu navegador; o servidor só guarda texto cifrado.',
  },
}

/** The file page. */
export function fileSharePage(nonce: string): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>NoteFlare</title>
<style nonce="${nonce}">
  :root { color-scheme: light dark; --bg: #faf8f4; --fg: #22201c; --muted: #77716a; --card: #fff; --line: #e7e2da; --accent: #f97316; --accent-fg: #fff; --bad: #c2410c; }
  @media (prefers-color-scheme: dark) { :root { --bg: #161513; --fg: #ece8e1; --muted: #9a948b; --card: #201f1c; --line: #34312c; --bad: #fb923c; } }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.55 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 560px; margin: 0 auto; padding: 56px 20px; }
  article { background: var(--card); border: 1px solid var(--line); border-radius: 18px; padding: 26px 28px; }
  h1 { font-size: 1.35rem; line-height: 1.3; margin: 0 0 4px; overflow-wrap: anywhere; }
  .meta { color: var(--muted); font-size: 0.9rem; margin: 0; }
  .msg { margin: 18px 0 0; padding: 12px 14px; border-radius: 12px; background: color-mix(in srgb, var(--fg) 6%, transparent); white-space: pre-wrap; overflow-wrap: anywhere; }
  .msg b { display: block; font-size: 0.8rem; color: var(--muted); font-weight: 600; margin-bottom: 4px; }
  form, .actions { display: flex; gap: 8px; margin-top: 20px; flex-wrap: wrap; }
  input { flex: 1; min-width: 0; font: inherit; padding: 10px 12px; border-radius: 10px; border: 1px solid var(--line); background: transparent; color: inherit; }
  button { font: inherit; font-weight: 600; padding: 10px 18px; border-radius: 10px; border: 0; background: var(--accent); color: var(--accent-fg); cursor: pointer; }
  button:disabled { opacity: 0.6; cursor: default; }
  #status { color: var(--muted); margin: 14px 0 0; }
  #status.bad { color: var(--bad); }
  .bar { height: 6px; border-radius: 6px; background: color-mix(in srgb, var(--fg) 10%, transparent); overflow: hidden; margin-top: 14px; }
  .bar span { display: block; height: 100%; width: 0; background: var(--accent); transition: width .2s; }
  #preview img, #preview video { display: block; max-width: 100%; max-height: 70vh; margin: 18px auto 0; border-radius: 12px; }
  [hidden] { display: none !important; }
  footer { color: var(--muted); font-size: 0.85rem; margin-top: 20px; text-align: center; }
</style>
</head>
<body>
<main>
  <article>
    <h1 id="name"></h1>
    <p class="meta" id="meta"></p>
    <div class="msg" id="msg" hidden><b id="msgLabel"></b><span id="msgText"></span></div>
    <form id="pw" hidden><input id="pwInput" type="password" autocomplete="off" required><button id="pwBtn" type="submit"></button></form>
    <div class="actions" id="actions" hidden><button id="dl" type="button"></button></div>
    <div class="bar" id="bar" hidden><span id="barFill"></span></div>
    <p id="status"></p>
    <div id="preview"></div>
  </article>
  <footer id="foot"></footer>
</main>
<script nonce="${nonce}">
(async () => {
  const S = ${JSON.stringify(STRINGS)};
  const lang = (navigator.language || 'en').slice(0, 2).toLowerCase();
  const t = S[lang] || S.en;
  const fmt = (s, v) => s.replace(/\\{(\\w+)\\}/g, (_, k) => String(v[k]));
  document.documentElement.lang = S[lang] ? lang : 'en';
  const $ = (id) => document.getElementById(id);
  const status = (msg, bad) => { $('status').textContent = msg; $('status').className = bad ? 'bad' : ''; };
  $('foot').textContent = t.foot;
  $('name').textContent = t.title;
  status(t.loading);

  const enc = (s) => new TextEncoder().encode(s);
  const unb64 = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4)), (c) => c.charCodeAt(0));
  const aes = (raw, usage) => crypto.subtle.importKey('raw', raw, 'AES-GCM', false, usage);
  const open = async (key, sealed, aad) => new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.slice(0, 12), additionalData: enc(aad) }, key, sealed.slice(12)));
  const size = (n) => n < 1024 ? n + ' B' : n < 1048576 ? Math.round(n / 1024) + ' KB' : n < 1073741824 ? (n / 1048576).toFixed(1).replace(/\\.0$/, '') + ' MB' : (n / 1073741824).toFixed(2).replace(/\\.?0+$/, '') + ' GB';
  const SHOWN = ['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif', 'video/mp4', 'video/webm'];
  const cleanName = (s) => (s || '').replace(/[\\\\/:*?"<>|\\u0000-\\u001f\\u007f]/g, '-').replace(/^[.\\s]+/, '').trim() || 'download';

  const id = location.pathname.split('/')[2] || '';
  if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return status(t.gone, true);
  let info;
  try {
    const res = await fetch('/f/' + id + '/info', { cache: 'no-store', credentials: 'omit' });
    if (res.status === 429) return status(t.busy, true);
    if (res.status === 410) { const e = await res.json().catch(() => ({})); return status(e.error === 'used_up' ? t.usedUp : t.expired, true); }
    if (!res.ok) return status(res.status === 404 ? t.gone : t.net, true);
    info = await res.json();
  } catch { return status(t.net, true); }

  // The link key: the #fragment, or PBKDF2 over the password.
  let linkKey;
  const fromPassword = async (password) => {
    const base = await crypto.subtle.importKey('raw', enc(password.normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: unb64(info.kdf.salt), iterations: info.kdf.iterations }, base, { name: 'AES-GCM', length: 128 }, false, ['decrypt']);
  };
  if (!info.kdf) {
    const frag = location.hash.slice(1);
    if (!/^[A-Za-z0-9_-]{22}$/.test(frag)) return status(t.noKey, true);
    linkKey = await aes(unb64(frag), ['decrypt']);
  }

  let fileKey, header;
  const unlock = async () => {
    const raw = await open(linkKey, unb64(info.key), 'fileshare:' + id);
    fileKey = await aes(raw, ['decrypt']);
    const hn = new Uint8Array(12); hn[3] = 1;
    const h = JSON.parse(new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: hn, additionalData: enc('file:' + info.fileId + ':header') }, fileKey, unb64(info.header))));
    if (typeof h.type !== 'string' || !Number.isSafeInteger(h.size) || !Number.isSafeInteger(h.chunk) || h.chunk < 1 || h.chunk > 67108864) throw new Error('header');
    header = h;
    if (info.message) {
      try { $('msgText').textContent = new TextDecoder().decode(await open(linkKey, unb64(info.message), 'fileshare:' + id + ':message')); $('msgLabel').textContent = t.message; $('msg').hidden = false; } catch {}
    }
  };
  const show = () => {
    const name = typeof header.name === 'string' && header.name ? header.name : t.title;
    $('name').textContent = name;
    document.title = name + ' · NoteFlare';
    const bits = [size(header.size), header.type];
    if (info.expiresAt) bits.push(fmt(t.expires, { date: new Date(info.expiresAt).toLocaleString(document.documentElement.lang, { dateStyle: 'medium', timeStyle: 'short' }) }));
    if (info.downloadsLeft !== null) bits.push(fmt(t.left, { n: info.downloadsLeft }));
    $('meta').textContent = bits.join(' · ');
    $('dl').textContent = t.download;
    $('actions').hidden = false;
    status('');
  };

  if (info.kdf) {
    status(t.locked);
    $('pwInput').placeholder = t.password;
    $('pwInput').setAttribute('aria-label', t.password);
    $('pwBtn').textContent = t.open;
    $('pw').hidden = false;
    $('pw').addEventListener('submit', async (e) => {
      e.preventDefault();
      $('pwBtn').disabled = true;
      status(t.loading);
      try { linkKey = await fromPassword($('pwInput').value); await unlock(); $('pw').hidden = true; show(); }
      catch { status(t.wrong, true); }
      finally { $('pwBtn').disabled = false; }
    });
  } else {
    try { await unlock(); show(); } catch { return status(t.bad, true); }
  }

  // Decrypt chunk n of the stream: nonce = 4 zero bytes then n (64-bit big endian); AAD marks the last chunk.
  const count = () => Math.max(1, Math.ceil(header.size / header.chunk));
  const cipherLength = (n) => (n < count() - 1 ? header.chunk : header.size - header.chunk * (count() - 1)) + 16;
  const chunk = async (n, data) => {
    const iv = new Uint8Array(12); new DataView(iv.buffer).setBigUint64(4, BigInt(n));
    return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc('file:' + info.fileId + ':' + n + ':' + (n === count() - 1 ? 1 : 0)) }, fileKey, data));
  };

  // Without a save picker (Firefox, Safari), a large file streams to disk through a small service
  // worker that only answers /f/__download/<id> with the chunks this page hands it (see /f/sw.js).
  const swSink = async (name, size) => {
    if (!('serviceWorker' in navigator) || typeof ReadableStream === 'undefined' || typeof MessageChannel === 'undefined') return null;
    try {
      const reg = await navigator.serviceWorker.register('/f/sw.js', { scope: '/f/' });
      const worker = reg.active || await new Promise((resolve, reject) => {
        const w = reg.installing || reg.waiting;
        if (!w) return reject(new Error('no worker'));
        const timer = setTimeout(() => reject(new Error('slow worker')), 5000);
        w.addEventListener('statechange', () => { if (w.state === 'activated') { clearTimeout(timer); resolve(w); } });
      });
      const dl = crypto.randomUUID();
      const ch = new MessageChannel();
      let pulls = 0, cancelled = false, wake = null;
      const ready = new Promise((resolve) => {
        const timer = setTimeout(() => resolve(false), 3000);
        ch.port1.onmessage = (e) => {
          if (e.data === 'ready') { clearTimeout(timer); resolve(true); }
          else if (e.data === 'pull') pulls++;
          else if (e.data === 'cancel') cancelled = true;
          if (wake) wake();
        };
      });
      worker.postMessage({ type: 'download', id: dl, name, size }, [ch.port2]);
      if (!(await ready)) { ch.port1.close(); return null; }
      const frame = document.createElement('iframe');
      frame.hidden = true; frame.src = '/f/__download/' + dl;
      document.body.append(frame);
      const later = () => setTimeout(() => frame.remove(), 60000);
      return {
        write: async (chunk) => {
          while (pulls === 0 && !cancelled) await new Promise((r) => { wake = r; });
          if (cancelled) throw new Error(t.net);
          pulls--;
          const copy = chunk.slice();
          ch.port1.postMessage(copy.buffer, [copy.buffer]);
        },
        close: async () => { ch.port1.postMessage('end'); later(); },
        abort: async () => { ch.port1.postMessage('abort'); later(); },
      };
    } catch { return null; }
  };

  $('dl').addEventListener('click', async () => {
    const shown = SHOWN.includes(header.type) && header.size <= 52428800;
    let writable = null;
    // Large files go straight to disk where the browser can; ask first, while the click counts.
    if (!shown && window.showSaveFilePicker) {
      try { writable = await (await window.showSaveFilePicker({ suggestedName: cleanName(header.name) })).createWritable(); }
      catch (e) { if (e && e.name === 'AbortError') return; writable = null; }
    }
    if (!writable && !shown && header.size >= 33554432) writable = await swSink(cleanName(header.name), header.size);
    $('dl').disabled = true;
    try {
      const start = await fetch('/f/' + id + '/start', { method: 'POST', cache: 'no-store', credentials: 'omit' });
      if (start.status === 410) { const e = await start.json().catch(() => ({})); throw new Error(e.error === 'used_up' ? t.usedUp : t.expired); }
      if (start.status === 429) throw new Error(t.busy);
      if (!start.ok) throw new Error(start.status === 404 ? t.gone : t.net);
      const { ticket, downloadsLeft } = await start.json();
      const res = await fetch('/f/' + id + '/data?t=' + encodeURIComponent(ticket), { cache: 'no-store', credentials: 'omit' });
      if (!res.ok || !res.body) throw new Error(t.net);
      $('bar').hidden = false;
      const reader = res.body.getReader();
      const parts = [];
      let n = 0, want = cipherLength(0), buf = new Uint8Array(want), have = 0, done = 0;
      for (;;) {
        const r = await reader.read();
        if (r.done) break;
        for (let at = 0; at < r.value.length;) {
          if (n >= count()) throw new Error(t.bad);
          const take = Math.min(want - have, r.value.length - at);
          buf.set(r.value.subarray(at, at + take), have); have += take; at += take;
          if (have === want) {
            let plain;
            try { plain = await chunk(n, buf); } catch { throw new Error(t.bad); }
            if (writable) await writable.write(plain); else parts.push(new Blob([plain]));
            done += plain.length; n++;
            const pct = header.size ? Math.round((done / header.size) * 100) : 100;
            $('barFill').style.width = pct + '%';
            status(fmt(t.progress, { pct }));
            if (n < count()) { want = cipherLength(n); buf = new Uint8Array(want); have = 0; }
          }
        }
      }
      if (n < count()) throw new Error(t.bad);
      if (writable) await writable.close();
      else {
        const blob = new Blob(parts, { type: shown ? header.type : 'application/octet-stream' });
        const url = URL.createObjectURL(blob);
        if (shown) {
          const el = document.createElement(header.type.startsWith('video/') ? 'video' : 'img');
          if (el.tagName === 'VIDEO') { el.controls = true; el.muted = true; el.loop = true; el.playsInline = true; el.autoplay = !matchMedia('(prefers-reduced-motion: reduce)').matches; }
          else el.alt = '';
          el.src = url;
          $('preview').replaceChildren(el);
        }
        // A download with the file's own name; a decrypted file is never opened as a page here.
        const a = document.createElement('a');
        a.href = shown ? url : URL.createObjectURL(new Blob(parts, { type: 'application/octet-stream' }));
        a.download = cleanName(header.name);
        document.body.append(a); a.click(); a.remove();
      }
      if (downloadsLeft !== null) { info.downloadsLeft = downloadsLeft; show(); }
      status(t.done);
      if (downloadsLeft === 0) $('actions').hidden = true;
    } catch (e) {
      if (writable) await writable.abort().catch(() => {});
      status(e && e.message ? e.message : t.net, true);
    } finally { $('dl').disabled = false; $('bar').hidden = true; }
  });
})();
</script>
</body>
</html>`
}

/**
 * The share host's only service worker, scoped to /f/: it answers /f/__download/<id> with the
 * decrypted chunks a file page hands it over a MessageChannel, as a download, one chunk at a time,
 * and touches nothing else. It holds no keys and sees only what that page already decrypted.
 */
export const FILE_SHARE_SW = `const downloads = new Map()
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))
self.addEventListener('message', (event) => {
  const d = event.data, port = event.ports[0]
  if (!d || d.type !== 'download' || !port || typeof d.id !== 'string' || !/^[0-9a-f-]{36}$/.test(d.id)) return
  const stream = new ReadableStream({
    start(controller) {
      port.onmessage = ({ data }) => {
        if (data === 'end') { controller.close(); port.close() }
        else if (data === 'abort') { controller.error(new Error('stopped')); port.close() }
        else if (data instanceof ArrayBuffer) controller.enqueue(new Uint8Array(data))
      }
    },
    pull() { port.postMessage('pull') },
    cancel() { port.postMessage('cancel'); port.close() },
  }, { highWaterMark: 1 })
  downloads.set(d.id, { stream, name: typeof d.name === 'string' ? d.name : 'download', size: Number.isSafeInteger(d.size) ? d.size : null })
  setTimeout(() => downloads.delete(d.id), 60000)
  port.postMessage('ready')
})
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url)
  if (url.origin !== self.location.origin || !url.pathname.startsWith('/f/__download/')) return
  const id = url.pathname.slice('/f/__download/'.length)
  const d = downloads.get(id)
  downloads.delete(id)
  if (!d) return event.respondWith(new Response('Not found', { status: 404 }))
  const ascii = d.name.replace(/[^\\x20-\\x7e]|["\\\\]/g, '_')
  event.respondWith(new Response(d.stream, { headers: {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': 'attachment; filename="' + ascii + '"; filename*=UTF-8\\'\\'' + encodeURIComponent(d.name),
    ...(d.size !== null ? { 'Content-Length': String(d.size) } : {}),
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  } }))
})
`

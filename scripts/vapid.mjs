#!/usr/bin/env node
/**
 * Make a VAPID key pair for reminder notifications (Web Push), with WebCrypto (Node 20+).
 *
 *   node scripts/vapid.mjs [mailto:you@example.com]
 *
 * Prints the public key and the `wrangler secret put` commands to store all three secrets.
 * Nothing is written to disk: paste each value into wrangler's prompt, then clear your terminal.
 */
const subject = process.argv[2] ?? 'mailto:you@example.com'
if (!/^mailto:.+@.+/.test(subject) && !/^https:\/\/.+/.test(subject)) {
  console.error('The subject must be mailto:you@example.com or an https:// URL.')
  process.exit(1)
}

const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])
const b64url = (bytes) => Buffer.from(bytes).toString('base64url')
const pub = b64url(new Uint8Array(await crypto.subtle.exportKey('raw', publicKey)))
const { d } = await crypto.subtle.exportKey('jwk', privateKey)

console.log(`VAPID public key:  ${pub}
VAPID private key: ${d}
Subject:           ${subject}

Store them as Worker secrets (paste each value when asked), then redeploy:

  bunx wrangler secret put VAPID_PUBLIC_KEY     # ${pub}
  bunx wrangler secret put VAPID_PRIVATE_KEY    # the private key above
  bunx wrangler secret put VAPID_SUBJECT        # ${subject}

For local development, put the same three lines in .dev.vars (never commit it):

  VAPID_PUBLIC_KEY=${pub}
  VAPID_PRIVATE_KEY=${d}
  VAPID_SUBJECT=${subject}

Keep the private key secret. With new keys, every browser subscribes again the next time
NoteFlare is opened there.`)

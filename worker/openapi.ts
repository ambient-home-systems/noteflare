/**
 * OpenAPI 3.1 description of the public API, served at /api/v1/openapi.json.
 * The encryption format is documented in docs/API.md; the server only ever
 * handles the encrypted fields described here.
 */
export function openApiSpec(origin: string) {
  const b64 = { type: 'string', contentEncoding: 'base64' } as const
  const ref = (name: string) => ({ $ref: `#/components/schemas/${name}` })
  const json = (schema: object) => ({ content: { 'application/json': { schema } } })
  const error = (description: string) => ({ description, ...json(ref('Error')) })
  const id = { name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }

  return {
    openapi: '3.1.0',
    info: {
      title: 'NoteFlare API',
      version: '1.0.0',
      description:
        'End-to-end encrypted notes. Every note body is AES-256-GCM ciphertext produced by the client; ' +
        'the server never sees plaintext. Clients need a personal access token to call the API and ' +
        "the user's passphrase to decrypt notes. See docs/API.md for the encryption format.",
      license: { name: 'MIT' },
    },
    servers: [{ url: `${origin}/api/v1` }],
    security: [{ token: [] }],
    components: {
      securitySchemes: {
        token: {
          type: 'http',
          scheme: 'bearer',
          description: 'Personal access token (nf_…) created in NoteFlare under Account → Integrations.',
        },
      },
      schemas: {
        Error: {
          type: 'object',
          required: ['error'],
          properties: { error: { type: 'string' }, message: { type: 'string' } },
        },
        Me: {
          type: 'object',
          required: ['email', 'hasVault', 'auth', 'scope', 'attachments'],
          properties: {
            email: { type: 'string' },
            hasVault: { type: 'boolean' },
            auth: { enum: ['session', 'token'] },
            scope: { enum: ['read', 'write'] },
            attachments: { type: 'boolean', description: 'This deployment can store encrypted attachments' },
            maxUploadBytes: { type: 'integer', description: 'Largest file this deployment takes, before encryption (MAX_UPLOAD_MB)' },
            shareOrigin: { type: 'string', description: 'Where public links point (https://<SHARE_HOST>); absent when they use this origin' },
            iosShortcutUrl: { type: 'string', description: "An iCloud link to the owner's iPhone Shortcut for saving links (IOS_SHORTCUT_URL); absent when unset" },
          },
        },
        Vault: {
          type: 'object',
          description: 'The data key (DEK), wrapped with a passphrase-derived key and with the recovery key.',
          required: ['kdf', 'wrappedDek', 'recoveryDek', 'version'],
          properties: {
            kdf: {
              type: 'object',
              required: ['name', 'salt', 'memoryKiB', 'iterations', 'parallelism'],
              properties: {
                name: { const: 'argon2id' },
                salt: b64,
                memoryKiB: { type: 'integer' },
                iterations: { type: 'integer' },
                parallelism: { type: 'integer' },
              },
            },
            wrappedDek: { ...b64, description: 'iv (12 bytes) || AES-GCM(KEK, DEK), AAD "noteflare:dek:v1"' },
            recoveryDek: { ...b64, description: 'Same, wrapped with the recovery key' },
            version: { type: 'integer' },
          },
        },
        Note: {
          type: 'object',
          required: ['id', 'ciphertext', 'iv', 'pinned', 'archived', 'trashedAt', 'position', 'version', 'createdAt', 'updatedAt'],
          properties: {
            id: { type: 'string', format: 'uuid' },
            ciphertext: { ...b64, description: 'AES-256-GCM(DEK, JSON {title, body, color, labels, reminder?}), AAD "note:<id>"' },
            iv: { ...b64, description: '12 random bytes' },
            pinned: { type: 'boolean' },
            archived: { type: 'boolean' },
            trashedAt: { type: ['integer', 'null'], description: 'When the note went to the trash, by the server clock (ms since epoch); null = not in trash' },
            position: { type: 'number', description: 'Sort key, higher first' },
            version: { type: 'integer', description: 'Incremented by the server on every change' },
            createdAt: { type: 'integer' },
            updatedAt: { type: 'integer', description: 'Server time (ms) of the last change; use as the sync cursor' },
          },
        },
        NoteWrite: {
          type: 'object',
          required: ['ciphertext', 'iv', 'pinned', 'archived', 'trashedAt', 'position', 'baseVersion'],
          properties: {
            ciphertext: b64,
            iv: b64,
            pinned: { type: 'boolean' },
            archived: { type: 'boolean' },
            trashedAt: { type: ['integer', 'null'], description: 'null = not in the trash; any number = in the trash. The server records its own time, and keeps it while the note stays in the trash' },
            position: { type: 'number' },
            baseVersion: { type: 'integer', description: '0 to create; otherwise the version this edit is based on' },
            keep: {
              type: 'boolean',
              description:
                'Set on an update that changed the title or text: the server keeps the copy this save replaces as an earlier version (at most one every 5 minutes; ignored on a create). Earlier versions are read and restored in the web app only (/notes/{id}/revisions is not open to tokens).',
            },
          },
        },
        Conflict: {
          type: 'object',
          required: ['error', 'current'],
          properties: { error: { const: 'conflict' }, current: ref('Note') },
        },
      },
    },
    paths: {
      '/health': {
        get: {
          summary: 'Health check and server version (no token needed)',
          security: [],
          responses: { 200: { description: 'OK: `{ ok: true, api: "v1", version: "0.1.0" }`' } },
        },
      },
      '/version': {
        get: {
          summary: "This deployment's version and the newest release of UPDATE_CHECK_REPO",
          description:
            'When the deployment sets UPDATE_CHECK_REPO, the server asks GitHub for its latest release at most every 6 hours. `refresh=1` skips that cache (at most once a minute). Without it (the default) or with "off", `checkEnabled` is false and `latest` is null.',
          parameters: [{ name: 'refresh', in: 'query', required: false, schema: { type: 'string', enum: ['1'] } }],
          responses: {
            200: {
              description: 'Version information',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    required: ['version', 'checkEnabled', 'latest', 'updateAvailable', 'checkedAt'],
                    properties: {
                      version: { type: 'string', example: '0.1.0' },
                      checkEnabled: { type: 'boolean' },
                      updateAvailable: { type: 'boolean' },
                      checkedAt: { type: ['integer', 'null'], description: 'ms since epoch' },
                      latest: {
                        type: ['object', 'null'],
                        properties: {
                          version: { type: 'string' },
                          name: { type: 'string' },
                          url: { type: 'string', format: 'uri' },
                          publishedAt: { type: ['string', 'null'], format: 'date-time' },
                          notes: { type: 'string', description: 'Release notes in Markdown' },
                        },
                      },
                    },
                  },
                },
              },
            },
          },
        },
      },
      '/me': {
        get: {
          summary: 'Who the token belongs to and what it may do',
          responses: { 200: json(ref('Me')), 401: error('Missing, unknown, revoked or expired token') },
        },
      },
      '/vault': {
        get: {
          summary: 'Wrapped data key and KDF parameters, needed to unlock with the passphrase',
          responses: { 200: json(ref('Vault')), 404: error('The user has not set up NoteFlare yet') },
        },
      },
      '/notes': {
        get: {
          summary: 'Notes changed after a point in time (all notes when since=0)',
          description:
            'Oldest first, in (updatedAt, id) order. For a large notebook, page with `limit`: ask for the next page with the last row\'s `updatedAt` as `since` and its `id` as `after`, until a page has fewer than `limit` rows.',
          parameters: [
            { name: 'since', in: 'query', schema: { type: 'integer', default: 0 } },
            { name: 'limit', in: 'query', description: 'At most this many notes (1–1000). Without it, all of them.', schema: { type: 'integer', minimum: 1, maximum: 1000 } },
            { name: 'after', in: 'query', description: 'Continue after this note id, among notes with updatedAt equal to since.', schema: { type: 'string', format: 'uuid' } },
          ],
          responses: { 200: json({ type: 'array', items: ref('Note') }), 400: error('limit or after is not valid') },
        },
      },
      '/notes/index': {
        get: {
          summary: 'Ids and versions of all notes (detect notes deleted elsewhere)',
          responses: {
            200: json({
              type: 'array',
              items: { type: 'object', properties: { id: { type: 'string' }, version: { type: 'integer' } } },
            }),
          },
        },
      },
      '/notes/{id}': {
        get: {
          summary: 'One note',
          parameters: [id],
          responses: { 200: json(ref('Note')), 404: error('No such note') },
        },
        put: {
          summary: 'Create (baseVersion 0) or update a note. Requires a write token.',
          parameters: [id],
          requestBody: { required: true, ...json(ref('NoteWrite')) },
          responses: {
            200: json(ref('Note')),
            403: error('Read-only token'),
            404: error('Note no longer exists (deleted forever)'),
            409: { description: 'The note changed since baseVersion; the current copy is returned', ...json(ref('Conflict')) },
          },
        },
        delete: {
          summary: 'Delete forever. Only notes already in the trash. Requires a write token.',
          parameters: [id],
          responses: { 204: { description: 'Deleted' }, 403: error('Read-only token'), 404: error('Not found or not in the trash') },
        },
      },
      '/notes/batch': {
        post: {
          summary: 'Create up to 40 notes in one transaction. Requires a write token.',
          requestBody: {
            required: true,
            ...json({
              type: 'object',
              required: ['notes'],
              properties: {
                notes: {
                  type: 'array',
                  maxItems: 40,
                  items: {
                    allOf: [
                      { type: 'object', required: ['id'], properties: { id: { type: 'string', format: 'uuid' } } },
                      ref('NoteWrite'),
                    ],
                  },
                },
              },
            }),
          },
          responses: { 200: { description: 'Created ids and skipped (already existing) ids' }, 403: error('Read-only token') },
        },
      },
      '/backups': {
        get: {
          summary: 'Daily encrypted backups saved by the server, newest first (empty without attachment storage)',
          responses: {
            200: json({
              type: 'object',
              properties: {
                backups: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: { date: { type: 'string', format: 'date' }, size: { type: 'integer' } },
                  },
                },
              },
            }),
          },
        },
      },
      '/backups/{date}': {
        get: {
          summary: 'One backup: the same encrypted JSON file the app exports',
          parameters: [{ name: 'date', in: 'path', required: true, schema: { type: 'string', format: 'date' } }],
          responses: {
            200: { description: 'The backup file', content: { 'application/json': { schema: { type: 'object' } } } },
            400: error('Not a YYYY-MM-DD date'),
            404: error('No backup for that day'),
            501: error('This deployment has no attachment storage'),
          },
        },
      },
      '/blobs/{id}': {
        get: {
          summary: 'An encrypted attachment (image or file): iv || AES-GCM ciphertext, AAD "blob:<id>"',
          parameters: [id],
          responses: {
            200: { description: 'The encrypted attachment', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } },
            404: error('No such attachment'),
            501: error('This deployment has no attachment storage'),
          },
        },
        put: {
          summary: 'Store an encrypted attachment (at most 10 MB before encryption). Requires a write token.',
          parameters: [id],
          requestBody: { required: true, content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } },
          responses: {
            201: { description: 'Stored' },
            403: error('Read-only token'),
            413: error('Larger than the limit'),
            501: error('This deployment has no attachment storage'),
            507: error('Past MAX_STORAGE_MB_PER_USER: quota_exceeded, with used and limit in bytes'),
          },
        },
        delete: {
          summary: 'Delete an attachment of either format (a blob or a file). Requires a write token.',
          parameters: [id],
          responses: { 204: { description: 'Deleted' }, 403: error('Read-only token'), 501: error('This deployment has no attachment storage') },
        },
      },
      '/files': {
        post: {
          summary: 'Start storing an encrypted file (attachment format v2). Requires a write token.',
          description:
            'Send the encrypted size, the file key wrapped by the data key and the encrypted header. Then PUT the parts and POST /files/{id}/complete. A file past one part becomes an R2 multipart upload; one never finished is removed after a day.',
          requestBody: {
            required: true,
            ...json({
              type: 'object',
              required: ['id', 'size', 'key', 'header'],
              properties: {
                id: { type: 'string', format: 'uuid' },
                size: { type: 'integer', description: 'Bytes of ciphertext: the plaintext plus 16 per 4 MiB chunk' },
                key: { type: 'string', description: 'base64(iv || AES-GCM(file key)) under the data key, AAD "filekey:<id>"' },
                header: { type: 'string', description: 'base64 AES-GCM of {name, type, size, chunk} under the file key, AAD "file:<id>:header"' },
              },
            }),
          },
          responses: {
            201: json({ type: 'object', properties: { id: { type: 'string' }, partSize: { type: 'integer' }, parts: { type: 'integer' } } }),
            400: error('Bad id, size, key or header'),
            409: error('A file with this id exists'),
            413: error('Larger than MAX_UPLOAD_MB'),
            501: error('This deployment has no attachment storage'),
            507: error('The whole file would go past MAX_STORAGE_MB_PER_USER: quota_exceeded, with used and limit in bytes'),
          },
        },
      },
      '/files/{id}/parts/{n}': {
        put: {
          summary: 'Upload part n (from 1): exactly partSize bytes, the last part what is left. Requires a write token.',
          parameters: [id, { name: 'n', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
          requestBody: { required: true, content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } },
          responses: {
            200: json({ type: 'object', properties: { n: { type: 'integer' }, etag: { type: 'string' } } }),
            400: error('Wrong part number or size'),
            404: error('No such upload'),
            409: error('Already complete'),
            411: error('No Content-Length'),
          },
        },
      },
      '/files/{id}/complete': {
        post: {
          summary: 'Join the parts. Send every part in order with the etag its upload returned.',
          parameters: [id],
          requestBody: {
            required: true,
            ...json({ type: 'object', properties: { parts: { type: 'array', items: { type: 'object', properties: { n: { type: 'integer' }, etag: { type: 'string' } } } } } }),
          },
          responses: { 200: { description: 'Stored' }, 400: error('Parts missing, or the total is not the declared size'), 404: error('No such upload') },
        },
      },
      '/files/{id}': {
        get: {
          summary: 'An encrypted file, whole or a byte range (Range: bytes=…). Its wrapped key and encrypted header are in X-File-Key and X-File-Header.',
          parameters: [id, { name: 'Range', in: 'header', schema: { type: 'string' } }],
          responses: {
            200: { description: 'The encrypted file: the chunks back to back', content: { 'application/octet-stream': { schema: { type: 'string', format: 'binary' } } } },
            206: { description: 'The requested range' },
            404: error('No such file'),
            416: error('Range outside the file'),
          },
        },
        delete: {
          summary: 'Delete a file, or cancel its upload. Requires a write token.',
          parameters: [id],
          responses: { 204: { description: 'Deleted' }, 403: error('Read-only token') },
        },
      },
      '/storage': {
        get: {
          summary: 'Bytes the attachments take in R2: yours, the whole bucket, and the free tier for comparison',
          responses: {
            200: json({
              type: 'object',
              properties: {
                used: { type: 'integer' },
                bucket: { type: 'integer' },
                freeTier: { type: 'integer' },
                partial: { type: 'boolean' },
                limit: { type: ['integer', 'null'], description: 'The most each person may store (MAX_STORAGE_MB_PER_USER), or null for no limit' },
              },
            }),
            501: error('This deployment has no attachment storage'),
          },
        },
      },
    },
  }
}

/**
 * A D1 stand-in on real SQLite (node:sqlite), with every migration applied, so Worker routes
 * run their actual SQL in tests. Covers what the Worker uses: prepare/bind, first, all, run, batch.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

const MIGRATIONS = join(__dirname, '../../migrations')

type Value = string | number | null

export function sqliteD1() {
  const db = new DatabaseSync(':memory:')
  for (const file of readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()) {
    db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'))
  }
  const toSql = (v: unknown): Value => (typeof v === 'boolean' ? (v ? 1 : 0) : (v as Value) ?? null)

  class Statement {
    constructor(
      readonly sql: string,
      readonly params: Value[] = [],
    ) {}
    bind(...values: unknown[]) {
      return new Statement(this.sql, values.map(toSql))
    }
    async first<T>(): Promise<T | null> {
      return (db.prepare(this.sql).get(...this.params) as T | undefined) ?? null
    }
    async all<T>() {
      return { results: db.prepare(this.sql).all(...this.params) as T[], success: true, meta: {} }
    }
    async run() {
      const r = db.prepare(this.sql).run(...this.params)
      return { success: true, meta: { changes: Number(r.changes) } }
    }
  }

  return {
    /** The SQLite database itself, to set up rows and check results directly. */
    sqlite: db,
    prepare: (sql: string) => new Statement(sql),
    async batch(statements: Statement[]) {
      db.exec('BEGIN')
      try {
        const out = []
        // Like D1: a statement that returns rows (SELECT, or RETURNING) gives them in `results`.
        for (const s of statements) out.push(/\breturning\b|^\s*select\b/i.test(s.sql) ? await s.all() : await s.run())
        db.exec('COMMIT')
        return out
      } catch (e) {
        db.exec('ROLLBACK')
        throw e
      }
    },
  }
}

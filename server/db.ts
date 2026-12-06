import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

export interface DbContext {
  db: Database.Database;
  dbPath: string;
}

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'db', 'migrations');

export function createDatabase(customPath?: string): DbContext {
  const dbPath =
    customPath ??
    process.env.REVIEWPROOF_DB_PATH ??
    path.resolve(process.cwd(), 'data', 'reviewproof.db');

  if (dbPath !== ':memory:') {
    const parentDir = path.dirname(dbPath);
    if (!fs.existsSync(parentDir)) {
      fs.mkdirSync(parentDir, { recursive: true });
    }
  }

  const db = new Database(dbPath);
  db.pragma('foreign_keys = ON');
  if (dbPath !== ':memory:') {
    db.pragma('journal_mode = WAL');
  }

  runMigrations(db);
  return { db, dbPath };
}

export function runMigrations(db: Database.Database): string[] {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  if (!fs.existsSync(MIGRATIONS_DIR)) {
    throw new Error(`Migrations directory missing: ${MIGRATIONS_DIR}`);
  }

  const appliedRows = db
    .prepare('SELECT version FROM schema_migrations')
    .all() as Array<{ version: string }>;
  const applied = new Set(appliedRows.map((r) => r.version));

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const newlyApplied: string[] = [];

  for (const file of files) {
    const version = file.replace(/\.sql$/, '');
    if (applied.has(version)) continue;

    // Strict path confinement check
    const fullPath = path.resolve(MIGRATIONS_DIR, file);
    if (!fullPath.startsWith(MIGRATIONS_DIR + path.sep)) {
      throw new Error(`Invalid migration path: ${file}`);
    }

    const sql = fs.readFileSync(fullPath, 'utf-8');
    const applyTx = db.transaction(() => {
      db.exec(sql);
      db.prepare('INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)').run(
        version,
        new Date().toISOString()
      );
    });
    applyTx();
    newlyApplied.push(version);
  }

  return newlyApplied;
}

export function resolveSafeFilePath(baseDir: string, relativePath: string): string {
  const normalizedBase = path.resolve(baseDir);
  if (relativePath.includes('\0')) {
    throw new Error('Null byte in path rejected');
  }
  const resolved = path.resolve(normalizedBase, relativePath);
  if (resolved !== normalizedBase && !resolved.startsWith(normalizedBase + path.sep)) {
    throw new Error('Path traversal attempt blocked');
  }
  return resolved;
}

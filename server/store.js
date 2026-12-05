// Caché local de velas cerradas (SQLite incluido en Node 24, sin dependencias nativas).
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

export function openStore(file) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = NORMAL;
    CREATE TABLE IF NOT EXISTS candles (
      ex TEXT NOT NULL, sym TEXT NOT NULL, tf TEXT NOT NULL, t INTEGER NOT NULL,
      o REAL, h REAL, l REAL, c REAL, v REAL, qv REAL, n INTEGER, tbv REAL,
      PRIMARY KEY (ex, sym, tf, t)
    ) WITHOUT ROWID;
  `);
  const ins = db.prepare('INSERT OR REPLACE INTO candles VALUES (?,?,?,?,?,?,?,?,?,?,?,?)');
  const sel = db.prepare(
    'SELECT t,o,h,l,c,v,qv,n,tbv FROM candles WHERE ex=? AND sym=? AND tf=? AND t<=? ORDER BY t DESC LIMIT ?',
  );

  return {
    close() { try { db.close(); } catch {} },
    /** Guarda solo velas ya cerradas. */
    put(ex, sym, tf, bars, tfMs) {
      const now = Date.now();
      const closed = bars.filter((b) => b.t + tfMs <= now);
      if (!closed.length) return;
      db.exec('BEGIN');
      try {
        for (const b of closed) ins.run(ex, sym, tf, b.t, b.o, b.h, b.l, b.c, b.v, b.qv, b.n, b.tbv);
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    },
    /** Las `limit` velas con t <= end, en orden ascendente. */
    get(ex, sym, tf, end, limit) {
      return sel.all(ex, sym, tf, end, limit).reverse().map((r) => ({ ...r }));
    },
  };
}

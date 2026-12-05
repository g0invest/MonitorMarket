// Cofre local para secretos guardados en disco (tokens de Telegram, claves de FRED / EIA / CoinGecko…).
// · En el ejecutable (Electron) cifra con el sistema operativo (DPAPI de Windows vía safeStorage): el archivo copiado a
//   otro PC o a otro usuario no se puede abrir.
// · Sin Electron: AES-256-GCM con una llave aleatoria propia de esta carpeta de datos (data/secrets/.llave).
// Los archivos antiguos en texto plano se leen una vez y se vuelven a guardar cifrados.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export function createVault(DATA, os = null) {
  const dir = path.join(DATA, 'secrets');
  fs.mkdirSync(dir, { recursive: true });
  const kf = path.join(dir, '.llave');
  let key;
  try { key = fs.readFileSync(kf); } catch {}
  if (!key || key.length !== 32) { key = crypto.randomBytes(32); fs.writeFileSync(kf, key, { mode: 0o600 }); }
  const local = {
    seal(buf) { const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', key, iv); const enc = Buffer.concat([c.update(buf), c.final()]); return Buffer.concat([iv, c.getAuthTag(), enc]); },
    open(buf) { const d = crypto.createDecipheriv('aes-256-gcm', key, buf.subarray(0, 12)); d.setAuthTag(buf.subarray(12, 28)); return Buffer.concat([d.update(buf.subarray(28)), d.final()]); },
  };
  const sealer = os ?? local;
  const via = os ? 'os' : 'local';
  return {
    /** Objeto → documento cifrado listo para JSON.stringify. */
    sealJson(obj) { return { __sealed: sealer.seal(Buffer.from(JSON.stringify(obj ?? null), 'utf8')).toString('base64'), via }; },
    /** Documento leído del disco → { value, plain } (plain = estaba sin cifrar: conviene volver a guardarlo). */
    openJson(doc) {
      if (!doc || typeof doc !== 'object' || typeof doc.__sealed !== 'string') return { value: doc, plain: true };
      const s = doc.via === 'os' ? os : local;
      if (!s) throw new Error('secreto cifrado por el sistema: solo se abre desde el ejecutable');
      return { value: JSON.parse(s.open(Buffer.from(doc.__sealed, 'base64')).toString('utf8')), plain: false };
    },
  };
}

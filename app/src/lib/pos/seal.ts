// AES-256-GCM sealing for POS tokens at rest. Key: POS_TOKEN_KEY (32 random bytes, base64), server env only.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function keyFrom(b64: string | undefined): Buffer {
  const key = Buffer.from(b64 ?? '', 'base64');
  if (key.length !== 32) throw new Error('POS_TOKEN_KEY must be 32 random bytes, base64-encoded.');
  return key;
}

export function seal(plain: string, b64Key = process.env.POS_TOKEN_KEY): string {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', keyFrom(b64Key), iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return `v1.${iv.toString('base64url')}.${c.getAuthTag().toString('base64url')}.${ct.toString('base64url')}`;
}

export function unseal(sealed: string, b64Key = process.env.POS_TOKEN_KEY): string {
  const [v, iv, tag, ct] = sealed.split('.');
  if (v !== 'v1' || !iv || !tag || ct === undefined) throw new Error('Unreadable sealed token.');
  const d = createDecipheriv('aes-256-gcm', keyFrom(b64Key), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

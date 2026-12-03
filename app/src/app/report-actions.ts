'use server';

import { z } from 'zod';
import { getUserClaims } from '@/lib/supabase/server';
import { reportError } from '@/lib/errors/report';

const Input = z.object({ message: z.string().max(300), digest: z.string().max(100).optional(), path: z.string().max(200) });

/**
 * A page crashed in the browser: record it with the server's errors (scrubbed and grouped by reportError).
 * Signed-in users only, so the public can't fill the error log.
 */
export async function reportClientError(input: z.input<typeof Input>): Promise<void> {
  const p = Input.safeParse(input);
  if (!p.success) return;
  const user = await getUserClaims();
  if (!user) return;
  await reportError('client', p.data.path, new Error(p.data.message || 'browser error'), p.data.digest);
}

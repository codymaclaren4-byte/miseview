import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { publicEnv } from '@/lib/env';
import { safeNext } from '@/lib/auth/validation';

// POST only, so a link or image on another site can't log people out.
export async function POST(request: Request) {
  const supabase = await createClient();
  await supabase.auth.signOut();
  // Optional same-site page to return to after signing back in (e.g. an invitation opened while signed in as someone else).
  let next = '';
  try { const fd = await request.formData(); next = safeNext(fd.get('next'), ''); } catch { /* no form body */ }
  const q = new URLSearchParams({ notice: 'signed-out', ...(next ? { next } : {}) });
  const res = NextResponse.redirect(`${publicEnv.appUrl}/login?${q}`, { status: 303 });
  res.cookies.delete('mv_org');
  return res;
}

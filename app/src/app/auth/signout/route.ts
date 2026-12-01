import { NextResponse } from 'next/server';
import { createClient } from '@/lib/supabase/server';
import { publicEnv } from '@/lib/env';

// POST only, so a link or image on another site can't log people out.
export async function POST() {
  const supabase = await createClient();
  await supabase.auth.signOut();
  const res = NextResponse.redirect(`${publicEnv.appUrl}/login?notice=signed-out`, { status: 303 });
  res.cookies.delete('mv_org');
  return res;
}

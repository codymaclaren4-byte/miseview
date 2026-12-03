import type { NextRequest } from 'next/server';
import { updateSession } from '@/lib/supabase/proxy';

export async function proxy(request: NextRequest) {
  return updateSession(request);
}

export const config = {
  // Skip static files, images and the app manifest (phones fetch it without signing in).
  matcher: ['/((?!_next/static|_next/image|fonts/|favicon|apple-touch-icon|manifest\\.webmanifest|.*\\.(?:svg|png|jpg|jpeg|webp|ico|woff2|txt)$).*)'],
};

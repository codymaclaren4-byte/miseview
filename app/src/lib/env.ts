// Public configuration only. These values are safe in the browser.
// Secret keys are read exclusively in server-only modules (see lib/supabase/admin.ts).

function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing environment variable ${name}. See app/.env.example.`);
  return value;
}

// process.env.NEXT_PUBLIC_* must be referenced literally so Next.js can inline them.
export const publicEnv = {
  supabaseUrl: required('NEXT_PUBLIC_SUPABASE_URL', process.env.NEXT_PUBLIC_SUPABASE_URL),
  supabaseKey: required('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY', process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY),
  appUrl: required('NEXT_PUBLIC_APP_URL', process.env.NEXT_PUBLIC_APP_URL).replace(/\/+$/, ''),
  // "Continue with Google" shows only once Google is turned on in Supabase (Authentication -> Providers -> Google).
  googleSignIn: process.env.NEXT_PUBLIC_GOOGLE_SIGN_IN === 'on',
};

if (publicEnv.supabaseKey.startsWith('sb_secret_')) {
  throw new Error('A secret key was put in NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY. Use the publishable key.');
}

import 'server-only';
import { adminClient } from '@/lib/supabase/admin';

/** Remove every stored file under <org>/ in a bucket (two levels: <org>/<item>/<file>). */
export async function removeFiles(bucket: string, orgId: string) {
  const store = adminClient().storage.from(bucket);
  for (let page = 0; page < 100; page++) {
    const { data: folders, error: listError } = await store.list(orgId, { limit: 100, offset: 0 });
    if (listError) throw new Error(`storage list failed (${bucket})`);
    if (!folders?.length) return;
    const paths: string[] = [];
    for (const f of folders) {
      if (f.id) { paths.push(`${orgId}/${f.name}`); continue; } // a file directly under the org
      const { data: inner, error: innerError } = await store.list(`${orgId}/${f.name}`, { limit: 1000 });
      if (innerError) throw new Error(`storage list failed (${bucket})`);
      for (const i of inner ?? []) paths.push(`${orgId}/${f.name}/${i.name}`);
    }
    if (!paths.length) return;
    const { error: removeError } = await store.remove(paths);
    if (removeError) throw new Error(`storage remove failed (${bucket})`);
  }
  throw new Error(`storage: files still left after many passes (${bucket})`);
}

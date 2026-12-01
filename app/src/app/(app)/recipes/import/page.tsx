import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { formatDate } from '@/core/format';
import { RecipeUploader, ImportPoller } from './RecipeUploader';
import { RetryImport } from './RetryImport';

export const metadata: Metadata = { title: 'Import recipes' };

const LABEL: Record<string, { text: string; tone: string }> = {
  uploading: { text: 'Uploading', tone: 'neutral' }, queued: { text: 'Waiting to read', tone: 'info' }, processing: { text: 'Reading…', tone: 'info' },
  done: { text: 'Done', tone: 'ok' }, failed: { text: 'Couldn’t read', tone: 'bad' },
};

export default async function ImportRecipesPage() {
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') redirect('/');
  const supabase = await createClient();
  const { data: imports } = await supabase.from('recipe_imports')
    .select('id, file_name, status, page_count, recipe_count, error, created_at').eq('org_id', ws.org.id).neq('status', 'uploading')
    .order('created_at', { ascending: false }).limit(100);
  const busy = (imports ?? []).some((i) => i.status === 'queued' || i.status === 'processing');
  const { count: drafts } = await supabase.from('recipes').select('id', { count: 'exact', head: true }).eq('org_id', ws.org.id).eq('status', 'draft');

  return (
    <div className="page wide">
      {busy && <ImportPoller />}
      <p className="crumbs"><Link href="/recipes" className="inline-link">Recipes</Link></p>
      <header className="page-head">
        <p className="eyebrow">Kitchen</p>
        <h1 className="h3">Import recipes from photos or PDFs</h1>
        <p className="muted">MiseView reads each recipe and saves it as a <strong>draft</strong>. Amounts are copied as written and converted exactly; anything unclear (like “a pinch” or “2–3”) is left for you to fill in. Ingredients link automatically only when the name matches one you already have.</p>
      </header>
      {(drafts ?? 0) > 0 && <p className="notice"><Link className="inline-link" href="/recipes">{drafts} imported draft{drafts === 1 ? '' : 's'} ready to check</Link>, then use the <Link className="inline-link" href="/setup">Setup assistant</Link> to connect purchases and recipes.</p>}
      <RecipeUploader />
      {imports && imports.length > 0 && (
        <section>
          <h2 className="h4">Imported files</h2>
          <div className="table-wrap">
            <table className="table compact">
              <thead><tr><th scope="col">File</th><th scope="col">Uploaded</th><th scope="col" className="num">Pages</th><th scope="col" className="num">Recipes found</th><th scope="col">Status</th></tr></thead>
              <tbody>{imports.map((i) => (
                <tr key={i.id}>
                  <td>{i.file_name ?? '—'}{i.error && <div className="err-msg">{i.error}</div>}</td>
                  <td className="tnum">{formatDate(i.created_at)}</td>
                  <td className="num tnum">{i.page_count ?? '—'}</td>
                  <td className="num tnum">{i.recipe_count ?? '—'}</td>
                  <td><span className={`badge badge-${LABEL[i.status]?.tone ?? 'neutral'}`}>{LABEL[i.status]?.text ?? i.status}</span>{i.status === 'failed' && <RetryImport id={i.id} />}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}

import type { Metadata } from 'next';
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { RecipeEditor, EMPTY_RECIPE } from '../RecipeEditor';
import { editorLists } from '../editor-data';

export const metadata: Metadata = { title: 'New recipe' };

export default async function NewRecipePage() {
  const ws = await requireWorkspace();
  if (ws.org.role === 'employee') redirect('/');
  const supabase = await createClient();
  const lists = await editorLists(supabase, ws.org.id);
  return (
    <div className="page wide">
      <p className="crumbs"><Link href="/recipes" className="inline-link">Recipes</Link></p>
      <header className="page-head"><p className="eyebrow">Kitchen</p><h1 className="h3">New recipe</h1></header>
      <RecipeEditor id={null} initial={EMPTY_RECIPE} ingredients={lists.ingredients} recipes={lists.recipes} canDelete={false} />
    </div>
  );
}

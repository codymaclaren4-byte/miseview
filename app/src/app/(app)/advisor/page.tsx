import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { requireWorkspace } from '@/lib/workspace';
import { createClient } from '@/lib/supabase/server';
import { Chat } from './Chat';

export const metadata: Metadata = { title: 'Advisor' };

export default async function AdvisorPage() {
  const ws = await requireWorkspace();
  if (ws.org.role !== 'owner' && ws.org.role !== 'manager') redirect('/');
  const supabase = await createClient();
  const { data } = await supabase.from('advisor_messages').select('role, content').eq('org_id', ws.org.id).eq('user_id', ws.user.id)
    .order('created_at', { ascending: true }).limit(40);
  return (
    <div className="page narrow-wide">
      <header className="page-head">
        <p className="eyebrow">Advisor</p>
        <h1 className="h3">Ask about your numbers</h1>
        <p className="muted small">Read-only: the advisor looks at your MiseView data (P&amp;L, menu, prices, spending) and can’t change anything. AI answers can be wrong: check the numbers it cites against the source pages before making decisions.</p>
      </header>
      <Chat initial={(data ?? []).map((m) => ({ role: m.role as 'user' | 'assistant', content: m.content }))} />
    </div>
  );
}

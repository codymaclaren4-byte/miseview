'use client';

import { Fragment, useState, useTransition } from 'react';
import { askAdvisor, clearAdvisor } from './actions';

type Msg = { role: 'user' | 'assistant'; content: string };

/** Minimal, safe rendering of the advisor's markdown: paragraphs, bullet lists, **bold**. No HTML injection. */
function Rich({ text }: { text: string }) {
  const blocks = text.split(/\n{2,}/);
  const inline = (s: string) => s.split(/(\*\*[^*]+\*\*)/g).map((part, i) =>
    part.startsWith('**') && part.endsWith('**') ? <strong key={i}>{part.slice(2, -2)}</strong> : <Fragment key={i}>{part}</Fragment>);
  return (
    <>{blocks.map((b, i) => {
      const lines = b.split('\n');
      if (lines.every((l) => /^\s*([-*•]|\d+\.)\s+/.test(l))) {
        return <ul key={i}>{lines.map((l, k) => <li key={k}>{inline(l.replace(/^\s*([-*•]|\d+\.)\s+/, ''))}</li>)}</ul>;
      }
      return <p key={i}>{lines.map((l, k) => <Fragment key={k}>{k > 0 && <br />}{inline(l.replace(/^#+\s*/, ''))}</Fragment>)}</p>;
    })}</>
  );
}

const STARTERS = [
  'What was my food cost last week, and why?',
  'Which menu items have the worst margins?',
  'Which ingredient prices went up this month?',
  'Where is most of my money going?',
];

export function Chat({ initial }: { initial: Msg[] }) {
  const [msgs, setMsgs] = useState<Msg[]>(initial);
  const [q, setQ] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const send = (text: string) => {
    if (!text.trim() || pending) return;
    setError(null);
    setMsgs((m) => [...m, { role: 'user', content: text }]);
    setQ('');
    start(async () => {
      const r = await askAdvisor(text);
      if (!r.ok) { setError(r.error); setMsgs((m) => m.slice(0, -1)); setQ(text); return; }
      setMsgs((m) => [...m, { role: 'assistant', content: r.answer }]);
    });
  };
  return (
    <div className="chat">
      <div className="chat-log" aria-live="polite">
        {msgs.length === 0 && (
          <div className="starters">
            <p className="muted">Ask about your food cost, margins, prices or spending. Answers use only your MiseView data and say when something is incomplete.</p>
            <div className="choice-row">{STARTERS.map((s) => <button key={s} type="button" className="btn btn-sm btn-ghost" onClick={() => send(s)}>{s}</button>)}</div>
          </div>
        )}
        {msgs.map((m, i) => <div key={i} className={`bubble ${m.role}`}>{m.role === 'assistant' ? <Rich text={m.content} /> : m.content}</div>)}
        {pending && <div className="bubble assistant muted">Looking at your numbers…</div>}
      </div>
      {error && <p className="form-status err" role="alert">{error}</p>}
      <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(q); }}>
        <label className="sr-only" htmlFor="ask">Your question</label>
        <textarea id="ask" rows={2} maxLength={2000} value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. Why was my food cost high last week?"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(q); } }} />
        <button className="btn" type="submit" disabled={pending || !q.trim()}>Ask</button>
      </form>
      {msgs.length > 0 && <button type="button" className="link-btn" onClick={() => { if (confirm('Clear this conversation?')) start(async () => { await clearAdvisor(); setMsgs([]); }); }}>Clear conversation</button>}
    </div>
  );
}

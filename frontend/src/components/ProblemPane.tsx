import { Clock, MemoryStick } from 'lucide-react';
import { useEffect, useState } from 'react';
import { fetchSubmissions } from '../api';
import type { ProblemDetail, Submission } from '../types';
import { VerdictBadge } from './VerdictConsole';

interface Props {
  problem: ProblemDetail | null;
  /** Bumped by the parent whenever a submission completes, to refresh the history tab. */
  historyVersion: number;
}

const DIFF_STYLE: Record<string, string> = {
  EASY: 'bg-emerald-500/10 text-emerald-400',
  MEDIUM: 'bg-amber-500/10 text-amber-400',
  HARD: 'bg-rose-500/10 text-rose-400',
};

/** Renders `inline code` spans inside plain text. */
function Inline({ text }: { text: string }) {
  return (
    <>
      {text.split(/(`[^`]+`)/g).map((part, i) =>
        part.startsWith('`') && part.endsWith('`') ? (
          <code key={i} className="rounded bg-zinc-800 px-1 py-0.5 font-mono text-[0.85em] text-orange-300">
            {part.slice(1, -1)}
          </code>
        ) : (
          <span key={i}>{part}</span>
        ),
      )}
    </>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-5">
      <h3 className="mb-1.5 text-xs font-semibold uppercase tracking-wider text-zinc-500">{title}</h3>
      {children}
    </section>
  );
}

function Mono({ text }: { text: string }) {
  return (
    <pre className="overflow-x-auto rounded-md border border-zinc-800 bg-zinc-900 p-3 font-mono text-xs leading-relaxed text-zinc-200">
      {text.replace(/\n$/, '') || ' '}
    </pre>
  );
}

function History({ slug, version }: { slug: string; version: number }) {
  const [items, setItems] = useState<Submission[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    fetchSubmissions(slug)
      .then((s) => !cancelled && setItems(s))
      .catch(() => !cancelled && setItems([]))
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, [slug, version]);

  if (loading) return <p className="text-sm text-zinc-500">Loading history...</p>;
  if (items.length === 0) return <p className="text-sm text-zinc-500">No submissions yet for this problem.</p>;

  return (
    <ul className="divide-y divide-zinc-800 rounded-md border border-zinc-800">
      {items.map((s) => (
        <li key={s.id} className="flex items-center gap-3 px-3 py-2 text-sm">
          {s.status === 'COMPLETED' ? (
            <VerdictBadge verdict={s.verdict} />
          ) : (
            <span className="rounded bg-zinc-800 px-2 py-0.5 text-xs text-zinc-400">{s.status}</span>
          )}
          <span className="font-mono text-xs uppercase text-zinc-400">{s.language}</span>
          <span className="rounded bg-zinc-800 px-1.5 text-[10px] uppercase text-zinc-500">{s.mode}</span>
          <span className="ml-auto flex items-center gap-3 text-xs text-zinc-500">
            {s.runtimeMs !== null && (
              <span className="flex items-center gap-1">
                <Clock size={12} />
                {s.runtimeMs} ms
              </span>
            )}
            {s.memoryKb !== null && (
              <span className="flex items-center gap-1">
                <MemoryStick size={12} />
                {Math.round(s.memoryKb / 1024)} MB
              </span>
            )}
            <span>{new Date(s.createdAt).toLocaleTimeString()}</span>
          </span>
        </li>
      ))}
    </ul>
  );
}

export default function ProblemPane({ problem, historyVersion }: Props) {
  const [tab, setTab] = useState<'description' | 'history'>('description');

  if (!problem) return <div className="p-6 text-sm text-zinc-500">Loading problem...</div>;

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 gap-1 border-b border-zinc-800 bg-zinc-900 px-3 pt-2">
        {(['description', 'history'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`rounded-t-md px-3 py-1.5 text-sm font-medium capitalize ${
              tab === t ? 'bg-zinc-950 text-white' : 'text-zinc-400 hover:text-white'
            }`}
          >
            {t === 'history' ? 'Submission History' : 'Description'}
          </button>
        ))}
      </div>

      <div className="flex-1 overflow-y-auto p-5">
        {tab === 'history' ? (
          <History slug={problem.slug} version={historyVersion} />
        ) : (
          <>
            <div className="flex items-center gap-3">
              <h1 className="text-xl font-semibold text-white">{problem.title}</h1>
              <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${DIFF_STYLE[problem.difficulty]}`}>
                {problem.difficulty}
              </span>
            </div>

            <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-zinc-300">
              <Inline text={problem.statement} />
            </p>

            <Block title="Input format">
              <p className="whitespace-pre-wrap text-sm text-zinc-300">
                <Inline text={problem.inputFormat} />
              </p>
            </Block>
            <Block title="Output format">
              <p className="whitespace-pre-wrap text-sm text-zinc-300">
                <Inline text={problem.outputFormat} />
              </p>
            </Block>

            <Block title="Examples">
              <div className="space-y-3">
                {problem.testCases.map((t) => (
                  <div key={t.ordinal} className="grid gap-2 sm:grid-cols-2">
                    <div>
                      <div className="mb-1 text-xs text-zinc-500">Input {t.ordinal}</div>
                      <Mono text={t.input} />
                    </div>
                    <div>
                      <div className="mb-1 text-xs text-zinc-500">Output</div>
                      <Mono text={t.expectedOutput} />
                    </div>
                  </div>
                ))}
              </div>
              <p className="mt-2 text-xs text-zinc-500">
                {problem.totalTestCases - problem.testCases.length} additional hidden test cases are used on Submit.
              </p>
            </Block>

            <Block title="Constraints">
              <ul className="list-inside list-disc space-y-0.5 text-sm text-zinc-300">
                {problem.constraints.split('\n').map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </Block>

            <Block title="Limits">
              <div className="flex flex-wrap gap-2 text-xs">
                <span className="rounded bg-zinc-800 px-2 py-1 text-zinc-300">Time: {problem.timeLimitMs} ms / test</span>
                <span className="rounded bg-zinc-800 px-2 py-1 text-zinc-300">Memory: {problem.memoryLimitMb} MB</span>
                <span className="rounded bg-zinc-800 px-2 py-1 text-zinc-300">Network: none</span>
                <span className="rounded bg-zinc-800 px-2 py-1 text-zinc-300">Max processes: 32</span>
              </div>
            </Block>
          </>
        )}
      </div>
    </div>
  );
}

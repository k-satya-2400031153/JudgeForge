import { AlertTriangle, CheckCircle2, Circle, Clock, Loader2, ShieldAlert, XCircle } from 'lucide-react';
import type { RunState, Verdict } from '../types';

const VERDICT_META: Record<Verdict, { label: string; style: string }> = {
  ACCEPTED: { label: 'Accepted', style: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/40' },
  WRONG_ANSWER: { label: 'Wrong Answer', style: 'bg-rose-500/15 text-rose-400 border-rose-500/40' },
  TLE: { label: 'Time Limit Exceeded', style: 'bg-amber-500/15 text-amber-400 border-amber-500/40' },
  MLE: { label: 'Memory Limit Exceeded', style: 'bg-amber-500/15 text-amber-400 border-amber-500/40' },
  COMPILATION_ERROR: { label: 'Compilation Error', style: 'bg-orange-500/15 text-orange-400 border-orange-500/40' },
  RUNTIME_ERROR: { label: 'Runtime Error', style: 'bg-rose-500/15 text-rose-400 border-rose-500/40' },
  SYSTEM_ERROR: { label: 'System Error', style: 'bg-zinc-500/15 text-zinc-300 border-zinc-500/40' },
};

export function VerdictBadge({ verdict }: { verdict: Verdict | null | undefined }) {
  if (!verdict) return null;
  const meta = VERDICT_META[verdict];
  return <span className={`rounded border px-2 py-0.5 text-xs font-semibold ${meta.style}`}>{meta.label}</span>;
}

interface Step {
  key: string;
  label: string;
  state: 'done' | 'active' | 'pending';
}

function buildSteps(run: RunState): Step[] {
  const needsCompile = run.language !== 'python';
  const rank: Record<string, number> = { QUEUED: 0, COMPILING: 1, RUNNING: 2, COMPLETED: 3 };
  const current = run.status ? rank[run.status] : -1;
  const mk = (key: string, label: string, at: number): Step => ({
    key,
    label,
    state: current > at ? 'done' : current === at ? 'active' : 'pending',
  });
  const steps = [mk('queued', 'Queued', 0)];
  if (needsCompile) steps.push(mk('compiling', 'Compiling', 1));
  const runLabel = run.currentTest && run.totalTests ? `Running ${run.currentTest}/${run.totalTests}` : 'Running';
  steps.push(mk('running', runLabel, 2));
  return steps;
}

function Pre({ title, text, tone = 'default' }: { title: string; text: string; tone?: 'default' | 'error' }) {
  return (
    <div>
      <div className="mb-1 text-xs text-zinc-500">{title}</div>
      <pre
        className={`max-h-40 overflow-auto rounded-md border p-2.5 font-mono text-xs leading-relaxed ${
          tone === 'error' ? 'border-rose-900/60 bg-rose-950/30 text-rose-200' : 'border-zinc-800 bg-zinc-900 text-zinc-200'
        }`}
      >
        {text.replace(/\n$/, '') || ' '}
      </pre>
    </div>
  );
}

export default function VerdictConsole({ run }: { run: RunState | null }) {
  if (!run) {
    return (
      <div className="flex h-full items-center justify-center p-4 text-sm text-zinc-500">
        Run the sample tests or submit your solution. Verdicts stream here live over WebSocket.
      </div>
    );
  }

  if (run.phase === 'error') {
    return (
      <div className="flex items-start gap-2 p-4 text-sm text-rose-300">
        <AlertTriangle size={16} className="mt-0.5 shrink-0" />
        <span>{run.error}</span>
      </div>
    );
  }

  const finished = run.phase === 'done' && run.verdict;
  const sub = run.submission;
  const failed = sub?.failedTestCase;

  return (
    <div className="h-full space-y-3 overflow-y-auto p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="rounded bg-zinc-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-zinc-400">
          {run.mode === 'run' ? 'Sample tests' : 'Full submission'}
        </span>

        {finished ? (
          <>
            {run.verdict === 'ACCEPTED' ? (
              <CheckCircle2 size={18} className="text-emerald-400" />
            ) : (
              <XCircle size={18} className="text-rose-400" />
            )}
            <VerdictBadge verdict={run.verdict} />
            <span className="text-sm text-zinc-400">
              {run.passedTests}/{run.totalTests} tests passed
            </span>
            {run.runtimeMs != null && (
              <span className="flex items-center gap-1 text-sm text-zinc-400">
                <Clock size={13} />
                {run.runtimeMs} ms
              </span>
            )}
          </>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            {run.phase === 'submitting' && (
              <span className="flex items-center gap-1.5 text-sm text-zinc-300">
                <Loader2 size={14} className="animate-spin" /> Submitting...
              </span>
            )}
            {run.phase === 'live' &&
              buildSteps(run).map((s, i, all) => (
                <div key={s.key} className="flex items-center gap-2">
                  <span
                    className={`flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                      s.state === 'done'
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-400'
                        : s.state === 'active'
                          ? 'border-orange-500/50 bg-orange-500/10 text-orange-300'
                          : 'border-zinc-700 text-zinc-500'
                    }`}
                  >
                    {s.state === 'done' ? (
                      <CheckCircle2 size={12} />
                    ) : s.state === 'active' ? (
                      <Loader2 size={12} className="animate-spin" />
                    ) : (
                      <Circle size={12} />
                    )}
                    {s.label}
                  </span>
                  {i < all.length - 1 && <span className="text-zinc-600">›</span>}
                </div>
              ))}
          </div>
        )}
      </div>

      {finished && sub && (
        <>
          {run.verdict === 'COMPILATION_ERROR' && sub.stderr && <Pre title="Compiler output" text={sub.stderr} tone="error" />}

          {run.verdict === 'WRONG_ANSWER' && failed && !failed.isHidden && (
            <div className="space-y-2">
              <div className="text-sm text-rose-300">Failed on sample test #{failed.ordinal}</div>
              <div className="grid gap-2 md:grid-cols-3">
                <Pre title="Input" text={failed.input ?? ''} />
                <Pre title="Expected" text={failed.expectedOutput ?? ''} />
                <Pre title="Your output" text={failed.actualOutput ?? ''} tone="error" />
              </div>
            </div>
          )}

          {failed?.isHidden && (
            <div className="flex items-start gap-2 rounded-md border border-zinc-800 bg-zinc-900 p-3 text-sm text-zinc-300">
              <ShieldAlert size={16} className="mt-0.5 shrink-0 text-amber-400" />
              <span>
                Failed on hidden test #{failed.ordinal}. Hidden test inputs and outputs are never revealed, so they cannot be
                reverse-engineered.
              </span>
            </div>
          )}

          {['RUNTIME_ERROR', 'TLE', 'MLE', 'SYSTEM_ERROR'].includes(run.verdict ?? '') && sub.stderr && (
            <Pre title="Details" text={sub.stderr} tone="error" />
          )}
        </>
      )}
    </div>
  );
}

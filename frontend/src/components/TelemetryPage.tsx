import { Activity, Clock, Hourglass, Layers, Skull } from 'lucide-react';
import { useEffect, useState } from 'react';
import { fetchTelemetry } from '../api';
import type { Telemetry } from '../types';

const VERDICT_BAR: Record<string, string> = {
  ACCEPTED: 'bg-emerald-500',
  WRONG_ANSWER: 'bg-rose-500',
  TLE: 'bg-amber-500',
  MLE: 'bg-yellow-500',
  COMPILATION_ERROR: 'bg-orange-500',
  RUNTIME_ERROR: 'bg-red-500',
  SYSTEM_ERROR: 'bg-zinc-500',
};

const MATRIX: Array<[string, string]> = [
  ['--network none', 'Network exfiltration'],
  ['--read-only + tmpfs /work', 'Host file read / write escape'],
  ['--pids-limit=32', 'Fork bomb'],
  ['--memory=128m, no swap', 'Memory bomb'],
  ['wall-clock watchdog + docker kill', 'Infinite loop'],
  ['--cap-drop=ALL, non-root, no-new-privileges', 'Privilege escalation'],
];

function Card({ icon, label, value, hint }: { icon: React.ReactNode; label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-lg border border-zinc-800 bg-zinc-900 p-4">
      <div className="flex items-center gap-2 text-xs uppercase tracking-wider text-zinc-500">
        {icon}
        {label}
      </div>
      <div className="mt-2 text-3xl font-semibold text-white">{value}</div>
      {hint && <div className="mt-1 text-xs text-zinc-500">{hint}</div>}
    </div>
  );
}

export default function TelemetryPage() {
  const [data, setData] = useState<Telemetry | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () =>
      fetchTelemetry()
        .then((t) => {
          if (alive) {
            setData(t);
            setError(null);
          }
        })
        .catch((e: Error) => alive && setError(e.message));
    void load();
    const id = setInterval(load, 3000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

  if (error && !data) return <div className="p-6 text-sm text-rose-300">Could not load telemetry: {error}</div>;
  if (!data) return <div className="p-6 text-sm text-zinc-500">Loading telemetry...</div>;

  const verdictTotal = Object.values(data.verdicts).reduce((a, b) => a + b, 0);
  const activeWorkers = data.queue.active;

  return (
    <div className="mx-auto h-full max-w-5xl space-y-6 overflow-y-auto p-6">
      <div>
        <h1 className="text-lg font-semibold text-white">System Telemetry</h1>
        <p className="text-sm text-zinc-500">Auto-refreshes every 3 seconds. Full time-series live in Grafana.</p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card icon={<Layers size={14} />} label="Queue depth" value={String(data.queue.waiting + data.queue.delayed)} hint={`${data.queue.waiting} waiting · ${data.queue.delayed} delayed`} />
        <Card icon={<Activity size={14} />} label="Active workers" value={String(activeWorkers)} hint="jobs executing in sandboxes" />
        <Card icon={<Clock size={14} />} label="Avg execution" value={data.avgRuntimeMs === null ? 'n/a' : `${data.avgRuntimeMs} ms`} hint={`${data.totalSubmissions} total submissions`} />
        <Card icon={<Skull size={14} />} label="Failed / DLQ" value={`${data.queue.failed} / ${data.queue.dlq}`} hint="infra failures after retries" />
      </div>

      <section className="rounded-lg border border-zinc-800 bg-zinc-900 p-4">
        <h2 className="mb-3 flex items-center gap-2 text-sm font-medium text-white">
          <Hourglass size={14} /> Verdict distribution
        </h2>
        {verdictTotal === 0 ? (
          <p className="text-sm text-zinc-500">No judged submissions yet.</p>
        ) : (
          <div className="space-y-2">
            {Object.entries(data.verdicts)
              .sort((a, b) => b[1] - a[1])
              .map(([verdict, count]) => (
                <div key={verdict} className="flex items-center gap-3 text-sm">
                  <span className="w-40 shrink-0 text-zinc-400">{verdict}</span>
                  <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-zinc-800">
                    <div
                      className={`h-full rounded-full ${VERDICT_BAR[verdict] ?? 'bg-zinc-500'}`}
                      style={{ width: `${(count / verdictTotal) * 100}%` }}
                    />
                  </div>
                  <span className="w-20 shrink-0 text-right text-zinc-300">
                    {count} ({Math.round((count / verdictTotal) * 100)}%)
                  </span>
                </div>
              ))}
          </div>
        )}
      </section>

      <section className="rounded-lg border border-zinc-800 bg-zinc-900 p-4">
        <h2 className="mb-3 text-sm font-medium text-white">Sandbox isolation matrix</h2>
        <table className="w-full text-left text-sm">
          <thead className="text-xs uppercase tracking-wider text-zinc-500">
            <tr>
              <th className="pb-2">Docker control</th>
              <th className="pb-2">Attack it stops</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-zinc-800">
            {MATRIX.map(([flag, attack]) => (
              <tr key={flag}>
                <td className="py-2 pr-4 font-mono text-xs text-orange-300">{flag}</td>
                <td className="py-2 text-zinc-300">{attack}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}

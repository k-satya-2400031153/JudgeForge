import { Activity, Code2, ShieldCheck } from 'lucide-react';
import type { ProblemSummary } from '../types';

export type View = 'workspace' | 'telemetry';

interface Props {
  problems: ProblemSummary[];
  activeSlug: string | null;
  view: View;
  onSelectProblem: (slug: string) => void;
  onChangeView: (v: View) => void;
}

export default function Navbar({ problems, activeSlug, view, onSelectProblem, onChangeView }: Props) {
  const tab = (v: View, label: string, icon: React.ReactNode) => (
    <button
      onClick={() => onChangeView(v)}
      className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition ${
        view === v ? 'bg-zinc-800 text-white' : 'text-zinc-400 hover:text-white'
      }`}
    >
      {icon}
      {label}
    </button>
  );

  return (
    <header className="flex h-12 shrink-0 items-center gap-4 border-b border-zinc-800 bg-zinc-900 px-4">
      <div className="flex items-center gap-2 font-semibold text-white">
        <span className="flex h-7 w-7 items-center justify-center rounded-md bg-orange-500 text-zinc-950">
          <Code2 size={16} />
        </span>
        JudgeForge
      </div>

      <nav className="flex items-center gap-1">
        {tab('workspace', 'Workspace', <Code2 size={14} />)}
        {tab('telemetry', 'Telemetry', <Activity size={14} />)}
      </nav>

      {view === 'workspace' && (
        <select
          value={activeSlug ?? ''}
          onChange={(e) => onSelectProblem(e.target.value)}
          className="ml-2 max-w-xs rounded-md border border-zinc-700 bg-zinc-800 px-2 py-1 text-sm text-zinc-100 outline-none focus:border-orange-500"
          aria-label="Select problem"
        >
          {problems.map((p, i) => (
            <option key={p.slug} value={p.slug}>
              {i + 1}. {p.title} ({p.difficulty})
            </option>
          ))}
        </select>
      )}

      <div className="ml-auto flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3 py-1 text-xs text-emerald-300">
        <ShieldCheck size={13} />
        Docker sandbox: no network · read-only FS · 128 MB · 32 PIDs
      </div>
    </header>
  );
}


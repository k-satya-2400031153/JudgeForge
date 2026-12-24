import Editor from '@monaco-editor/react';
import { Loader2, Play, RotateCcw, Send } from 'lucide-react';
import type { Language } from '../types';

export const LANGUAGES: Array<{ id: Language; label: string; monaco: string }> = [
  { id: 'python', label: 'Python 3', monaco: 'python' },
  { id: 'cpp', label: 'C++17', monaco: 'cpp' },
  { id: 'java', label: 'Java 21', monaco: 'java' },
];

interface Props {
  language: Language;
  code: string;
  busy: boolean;
  onLanguageChange: (l: Language) => void;
  onCodeChange: (code: string) => void;
  onReset: () => void;
  onRun: () => void;
  onSubmit: () => void;
}

export default function EditorPane({
  language,
  code,
  busy,
  onLanguageChange,
  onCodeChange,
  onReset,
  onRun,
  onSubmit,
}: Props) {
  const monacoLang = LANGUAGES.find((l) => l.id === language)?.monaco ?? 'python';

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b border-zinc-800 bg-zinc-900 px-3 py-2">
        <select
          value={language}
          onChange={(e) => onLanguageChange(e.target.value as Language)}
          className="rounded-md border border-zinc-700 bg-zinc-800 px-2 py-1 text-sm text-zinc-100 outline-none focus:border-orange-500"
          aria-label="Language"
        >
          {LANGUAGES.map((l) => (
            <option key={l.id} value={l.id}>
              {l.label}
            </option>
          ))}
        </select>

        <button
          onClick={onReset}
          title="Reset to starter template"
          className="flex items-center gap-1 rounded-md px-2 py-1 text-xs text-zinc-400 hover:bg-zinc-800 hover:text-white"
        >
          <RotateCcw size={13} />
          Reset
        </button>

        <div className="ml-auto flex items-center gap-2">
          <button
            onClick={onRun}
            disabled={busy}
            className="flex items-center gap-1.5 rounded-md bg-zinc-800 px-3 py-1.5 text-sm font-medium text-zinc-100 transition hover:bg-zinc-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {busy ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />}
            Run Sample Tests
          </button>
          <button
            onClick={onSubmit}
            disabled={busy}
            className="flex items-center gap-1.5 rounded-md bg-orange-500 px-3 py-1.5 text-sm font-semibold text-zinc-950 transition hover:bg-orange-400 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send size={14} />
            Submit
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1">
        <Editor
          height="100%"
          theme="vs-dark"
          language={monacoLang}
          path={`solution.${language}`}
          value={code}
          onChange={(v) => onCodeChange(v ?? '')}
          options={{
            fontSize: 14,
            fontFamily: 'JetBrains Mono, ui-monospace, monospace',
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            automaticLayout: true,
            tabSize: 4,
            padding: { top: 12 },
          }}
        />
      </div>
    </div>
  );
}

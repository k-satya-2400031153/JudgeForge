import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ApiError,
  createSubmission,
  fetchProblem,
  fetchProblems,
  fetchSubmission,
  openSubmissionSocket,
} from './api';
import EditorPane from './components/EditorPane';
import Navbar, { type View } from './components/Navbar';
import ProblemPane from './components/ProblemPane';
import TelemetryPage from './components/TelemetryPage';
import VerdictConsole from './components/VerdictConsole';
import type { Language, Mode, ProblemDetail, ProblemSummary, RunState, SubmissionEvent } from './types';

export default function App() {
  const [view, setView] = useState<View>('workspace');
  const [problems, setProblems] = useState<ProblemSummary[]>([]);
  const [slug, setSlug] = useState<string | null>(null);
  const [problem, setProblem] = useState<ProblemDetail | null>(null);
  const [language, setLanguage] = useState<Language>('python');
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [run, setRun] = useState<RunState | null>(null);
  const [historyVersion, setHistoryVersion] = useState(0);
  const [loadError, setLoadError] = useState<string | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const pollRef = useRef<number | null>(null);

  const closeLive = useCallback(() => {
    socketRef.current?.close();
    socketRef.current = null;
    if (pollRef.current !== null) {
      clearInterval(pollRef.current);
      pollRef.current = null;
    }
  }, []);

  useEffect(() => closeLive, [closeLive]);

  useEffect(() => {
    fetchProblems()
      .then((p) => {
        setProblems(p);
        if (p.length > 0) setSlug(p[0].slug);
      })
      .catch((e: Error) => setLoadError(e.message));
  }, []);

  useEffect(() => {
    if (!slug) return;
    setProblem(null);
    setRun(null);
    closeLive();
    fetchProblem(slug)
      .then(setProblem)
      .catch((e: Error) => setLoadError(e.message));
  }, [slug, closeLive]);

  const draftKey = `${slug}:${language}`;
  const code = drafts[draftKey] ?? problem?.starterCode[language] ?? '';

  const finish = useCallback(async (id: string, mode: Mode, lang: Language) => {
    closeLive();
    try {
      const sub = await fetchSubmission(id);
      setRun({
        phase: 'done',
        mode,
        language: lang,
        submissionId: id,
        status: 'COMPLETED',
        verdict: sub.verdict,
        passedTests: sub.passedTests,
        totalTests: sub.totalTests,
        runtimeMs: sub.runtimeMs,
        submission: sub,
      });
    } catch (e) {
      setRun({ phase: 'error', mode, language: lang, error: (e as Error).message });
    }
    setHistoryVersion((v) => v + 1);
  }, [closeLive]);

  const startSubmission = useCallback(
    async (mode: Mode) => {
      if (!problem) return;
      closeLive();
      setRun({ phase: 'submitting', mode, language });
      try {
        const created = await createSubmission({ problemSlug: problem.slug, language, sourceCode: code, mode });
        const id = created.submissionId;
        setRun({ phase: 'live', mode, language, submissionId: id, status: 'QUEUED' });

        const onEvent = (e: SubmissionEvent) => {
          if (e.status === 'COMPLETED') {
            void finish(id, mode, language);
          } else {
            setRun((prev) => ({
              ...(prev ?? { mode, language }),
              phase: 'live',
              submissionId: id,
              status: e.status,
              currentTest: e.currentTest,
              totalTests: e.totalTests,
              passedTests: e.passedTests,
            }));
          }
        };

        socketRef.current = openSubmissionSocket(id, onEvent, (clean) => {
          // Unexpected WebSocket loss: fall back to polling so the UI never hangs.
          if (!clean && pollRef.current === null) {
            pollRef.current = window.setInterval(async () => {
              try {
                const s = await fetchSubmission(id);
                if (s.status === 'COMPLETED') void finish(id, mode, language);
              } catch {
                /* keep polling */
              }
            }, 1000);
          }
        });
      } catch (e) {
        const err = e as ApiError;
        const message =
          err.status === 429
            ? `Rate limited: too many submissions. Retry in ${err.retryAfterSec ?? '?'}s.`
            : err.message;
        setRun({ phase: 'error', mode, language, error: message });
      }
    },
    [problem, language, code, closeLive, finish],
  );

  const busy = run?.phase === 'submitting' || run?.phase === 'live';

  if (loadError) {
    return <div className="p-8 text-rose-300">Could not reach the JudgeForge API: {loadError}</div>;
  }

  return (
    <div className="flex h-full flex-col">
      <Navbar problems={problems} activeSlug={slug} view={view} onSelectProblem={setSlug} onChangeView={setView} />

      {view === 'telemetry' ? (
        <TelemetryPage />
      ) : (
        <main className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-2">
          <section className="min-h-0 border-r border-zinc-800 bg-zinc-950">
            <ProblemPane problem={problem} historyVersion={historyVersion} />
          </section>
          <section className="flex min-h-0 flex-col">
            <div className="min-h-0 flex-[3]">
              <EditorPane
                language={language}
                code={code}
                busy={busy}
                onLanguageChange={setLanguage}
                onCodeChange={(c) => setDrafts((d) => ({ ...d, [draftKey]: c }))}
                onReset={() =>
                  setDrafts((d) => {
                    const next = { ...d };
                    delete next[draftKey];
                    return next;
                  })
                }
                onRun={() => void startSubmission('run')}
                onSubmit={() => void startSubmission('submit')}
              />
            </div>
            <div className="min-h-0 flex-[2] border-t border-zinc-800 bg-zinc-950">
              <VerdictConsole run={run} />
            </div>
          </section>
        </main>
      )}
    </div>
  );
}

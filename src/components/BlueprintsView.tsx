import { useState } from 'react';
import { Check, Copy, Download, FileCode2 } from 'lucide-react';
import type { BlueprintFile } from '../../shared/types.ts';
import type { Lang } from '../lib/format.ts';
import {
  localizeBlueprintService,
  localizeBlueprintSummary,
  UI_TEXT,
} from '../lib/i18n.ts';

interface BlueprintsViewProps {
  files: BlueprintFile[];
  lang: Lang;
}

export function BlueprintsView({ files, lang }: BlueprintsViewProps) {
  const t = UI_TEXT[lang].blueprints;
  const [serviceFilter, setServiceFilter] = useState<'all' | BlueprintFile['service']>('all');
  const [selectedId, setSelectedId] = useState(files[0]?.id ?? '');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const serviceFilters: Array<{ id: 'all' | BlueprintFile['service']; label: string }> = [
    { id: 'all', label: t.filterAll },
    { id: 'go-core', label: 'Go Core' },
    { id: 'python-ml', label: 'Python & ML' },
    { id: 'web-lite', label: 'HTML + HTMX' },
    { id: 'infra', label: 'Docker' },
  ];

  const visibleFiles =
    serviceFilter === 'all' ? files : files.filter((f) => f.service === serviceFilter);
  const activeFile =
    visibleFiles.find((f) => f.id === selectedId) ?? visibleFiles[0] ?? files[0];

  const handleCopy = async (file: BlueprintFile) => {
    try {
      await navigator.clipboard.writeText(file.content);
      setCopiedId(file.id);
      setTimeout(() => setCopiedId((prev) => (prev === file.id ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleDownload = (file: BlueprintFile) => {
    const blob = new Blob([file.content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = file.filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  if (!activeFile) {
    return (
      <div className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-8 text-center text-sm text-slate-500">
        {t.loading}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <section className="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg p-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              {t.archTitle}
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              {t.archSub}
            </p>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400 font-mono">
            {files.length} {t.filesCount}
          </span>
        </div>

        <pre className="p-4 rounded-md bg-slate-50 dark:bg-[#0B0F17] border border-slate-200 dark:border-slate-800 text-xs font-mono text-slate-700 dark:text-slate-300 overflow-x-auto leading-relaxed">
{`┌────────────────────┐   REST / SSE   ┌────────────────────────┐   Redis Streams   ┌──────────────────────┐
│  HTML + HTMX       │◄──────────────►│  Go Gateway (Fiber)    │──────────────────►│  Python Playwright   │
│  Tailwind+Chart.js │                │  Colly / Goquery Pool  │                   │  JS & Anti-bot       │
└────────────────────┘                └───────────┬────────────┘                   └──────────┬───────────┘
                                                  │                                           │
                                                  ▼                                           ▼
                                      ┌────────────────────────┐                   ┌──────────────────────┐
                                      │  TimescaleDB / PG      │◄──────────────────│  Python FastAPI ML   │
                                      │  Price history (90+ d) │                   │  Pandas+Scikit-learn │
                                      └────────────────────────┘                   └──────────────────────┘`}
        </pre>
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-4 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="p-3 border-b border-slate-200 dark:border-slate-800 flex flex-wrap gap-1">
            {serviceFilters.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setServiceFilter(f.id);
                  const next =
                    f.id === 'all' ? files : files.filter((x) => x.service === f.id);
                  if (next[0]) setSelectedId(next[0].id);
                }}
                className={`px-2.5 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap cursor-pointer ${
                  serviceFilter === f.id
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
            {visibleFiles.map((file) => {
              const active = file.id === activeFile.id;
              return (
                <button
                  key={file.id}
                  type="button"
                  onClick={() => setSelectedId(file.id)}
                  className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                    active
                      ? 'bg-blue-50/70 dark:bg-blue-950/30'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <div className="flex items-center gap-2">
                    <FileCode2
                      className={`w-4 h-4 shrink-0 ${
                        active
                          ? 'text-blue-600 dark:text-blue-400'
                          : 'text-slate-400 dark:text-slate-500'
                      }`}
                    />
                    <span
                      className={`text-sm font-mono truncate ${
                        active
                          ? 'text-blue-700 dark:text-blue-300 font-medium'
                          : 'text-slate-800 dark:text-slate-200'
                      }`}
                    >
                      {file.path}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 line-clamp-2 pl-6">
                    {localizeBlueprintSummary(file.id, file.summary, lang)}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-8 bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-lg overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-sm font-mono font-medium text-slate-900 dark:text-slate-100 truncate">
                {activeFile.path}
              </div>
              <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {localizeBlueprintService(activeFile.service, activeFile.serviceLabel, lang)}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleCopy(activeFile)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap"
              >
                {copiedId === activeFile.id ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    {t.copied}
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    {t.copy}
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => handleDownload(activeFile)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 text-white hover:bg-blue-700 transition-colors cursor-pointer whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                {t.download}
              </button>
            </div>
          </div>
          <div className="p-4 bg-slate-950 text-slate-100 overflow-x-auto max-h-[580px] overflow-y-auto">
            <pre className="text-xs font-mono leading-relaxed whitespace-pre">
              {activeFile.content}
            </pre>
          </div>
        </div>
      </section>
    </div>
  );
}

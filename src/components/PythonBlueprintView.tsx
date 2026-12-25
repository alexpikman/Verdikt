import { useEffect, useState } from 'react';
import { Check, Copy, FileCode } from 'lucide-react';
import type { BlueprintFileEntry } from '../../shared/types';

const POWERSHELL_COMMANDS = `cd pq-market-compare
python -m venv .venv
.\\.venv\\Scripts\\Activate.ps1
python -m pip install --upgrade pip
pip install -r backend\\requirements.txt
playwright install chromium
$env:ENABLE_MOCK = "1"
uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000 --reload`;

export function PythonBlueprintView() {
  const [files, setFiles] = useState<BlueprintFileEntry[]>([]);
  const [selectedPath, setSelectedPath] = useState<string>('');
  const [content, setContent] = useState<string>('');
  const [loadingList, setLoadingList] = useState(true);
  const [loadingFile, setLoadingFile] = useState(false);
  const [copiedKey, setCopiedKey] = useState<'cmd' | 'file' | null>(null);

  useEffect(() => {
    let active = true;
    fetch('/api/blueprints')
      .then((res) => res.json())
      .then((data: { files?: BlueprintFileEntry[] }) => {
        if (!active) return;
        const list = data.files ?? [];
        setFiles(list);
        if (list.length > 0) {
          const preferred = list.find((f) => f.path.endsWith('main.py')) ?? list[0];
          setSelectedPath(preferred.path);
        }
      })
      .finally(() => {
        if (active) setLoadingList(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedPath) return;
    let active = true;
    setLoadingFile(true);
    fetch(`/api/blueprints/file?path=${encodeURIComponent(selectedPath)}`)
      .then((res) => res.json())
      .then((data: { content?: string }) => {
        if (active) setContent(data.content ?? '');
      })
      .finally(() => {
        if (active) setLoadingFile(false);
      });
    return () => {
      active = false;
    };
  }, [selectedPath]);

  const copyText = async (text: string, key: 'cmd' | 'file') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Clipboard API unavailable
    }
  };

  return (
    <div className="space-y-6">
      <section className="bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-lg p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h2 className="text-base font-semibold text-[#111827] dark:text-[#E8EDF3]">
              Запуск Python FastAPI + Playwright на Windows (PowerShell)
            </h2>
            <p className="mt-1 text-xs text-[#5B6472] dark:text-[#8A96A8]">
              Самодостаточный нативный venv без Docker — включает WildberriesAdapter (httpx), OzonAdapter (Playwright Chromium), rapidfuzz и SQLite WAL.
            </p>
          </div>
          <button
            type="button"
            onClick={() => copyText(POWERSHELL_COMMANDS, 'cmd')}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#111827] dark:text-[#E8EDF3] border border-[#D5DCE6] dark:border-[#2B3748] rounded-md hover:bg-[#F1F4F8] dark:hover:bg-[#1A2330] transition-colors whitespace-nowrap shrink-0"
          >
            {copiedKey === 'cmd' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedKey === 'cmd' ? 'Скопировано' : 'Копировать команды'}</span>
          </button>
        </div>

        <pre className="mt-4 p-4 rounded-md bg-[#0F172A] text-[#E2E8F0] text-xs font-mono-num overflow-x-auto leading-relaxed">
          <code>{POWERSHELL_COMMANDS}</code>
        </pre>
      </section>

      <section className="grid grid-cols-1 lg:grid-cols-12 gap-0 bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-lg overflow-hidden">
        <div className="lg:col-span-4 border-b lg:border-b-0 lg:border-r border-[#E3E7EE] dark:border-[#222C3A]">
          <div className="px-4 py-3 border-b border-[#E3E7EE] dark:border-[#222C3A] text-xs font-medium text-[#5B6472] dark:text-[#8A96A8]">
            Файлы проекта ({files.length})
          </div>
          {loadingList ? (
            <div className="p-4 text-xs text-[#5B6472] dark:text-[#8A96A8]">Загрузка списка...</div>
          ) : (
            <div className="divide-y divide-[#E3E7EE] dark:divide-[#222C3A] max-h-[520px] overflow-y-auto">
              {files.map((file) => {
                const active = file.path === selectedPath;
                return (
                  <button
                    key={file.path}
                    type="button"
                    onClick={() => setSelectedPath(file.path)}
                    className={`w-full px-4 py-2.5 flex items-center justify-between gap-3 text-left text-xs transition-colors ${
                      active
                        ? 'bg-[#0F766E]/10 dark:bg-[#2DD4BF]/10 text-[#0F766E] dark:text-[#2DD4BF] font-medium'
                        : 'text-[#374151] dark:text-[#CBD5E1] hover:bg-[#F8FAFC] dark:hover:bg-[#17202C]'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <FileCode className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate font-mono-num">{file.path}</span>
                    </span>
                    <span className="font-mono-num text-[11px] text-[#5B6472] dark:text-[#8A96A8] shrink-0">
                      {(file.size / 1024).toFixed(1)} КБ
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-8 flex flex-col min-w-0">
          <div className="px-4 py-2.5 border-b border-[#E3E7EE] dark:border-[#222C3A] flex items-center justify-between gap-3 bg-[#F8FAFC] dark:bg-[#0E141C]">
            <span className="text-xs font-mono-num text-[#111827] dark:text-[#E8EDF3] truncate">
              pq-market-compare/{selectedPath}
            </span>
            <button
              type="button"
              onClick={() => copyText(content, 'file')}
              disabled={!content}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-[#111827] dark:text-[#E8EDF3] border border-[#D5DCE6] dark:border-[#2B3748] rounded hover:bg-white dark:hover:bg-[#1A2330] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {copiedKey === 'file' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
              <span>{copiedKey === 'file' ? 'Скопировано' : 'Копировать'}</span>
            </button>
          </div>

          <div className="flex-1 bg-[#0F172A] text-[#E2E8F0] max-h-[520px] overflow-auto">
            {loadingFile ? (
              <div className="p-6 text-xs text-[#94A3B8]">Чтение файла...</div>
            ) : (
              <pre className="p-4 text-[12px] leading-relaxed font-mono-num">
                <code>{content}</code>
              </pre>
            )}
          </div>
        </div>
      </section>
    </div>
  );
}

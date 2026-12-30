import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import type {
  AdapterStatus,
  CategoryRecord,
  ParserMode,
  SourceRecord,
  SourceType,
  ScoringWeights,
} from '../../shared/types';
import { WB_REGIONS } from '../../shared/regions';
import { adapterStateMeta, formatDateTime } from '../lib/format';
import { MarketplaceLogo } from './MarketplaceLogo';

interface AdminConsoleViewProps {
  categories: CategoryRecord[];
  sources: SourceRecord[];
  onRefreshRegistry: () => Promise<void>;
  dest: number;
  onDestChange: (value: number) => void;
  minSimilarity: number;
  onMinSimilarityChange: (value: number) => void;
  limit: number;
  onLimitChange: (value: number) => void;
  adapterStatuses: AdapterStatus[];
  weights: ScoringWeights;
  onWeightsChange: (value: ScoringWeights) => void;
  onSaveSettings: () => Promise<void>;
  savingSettings: boolean;
  categoriesOnly?: boolean;
}

const COLOR_SWATCHES = [
  { hex: '#CB11AB', label: 'Wildberries' },
  { hex: '#005BFF', label: 'Синий' },
  { hex: '#EAB308', label: 'Яндекс' },
  { hex: '#16A34A', label: 'Отзовик' },
  { hex: '#DC2626', label: 'Красный' },
  { hex: '#7C3AED', label: 'Фиолетовый' },
  { hex: '#0EA5E9', label: 'Голубой' },
  { hex: '#0F766E', label: 'Бирюзовый' },
  { hex: '#F97316', label: 'Оранжевый' },
  { hex: '#E11D48', label: 'Малиновый' },
];

const SOURCE_TYPE_LABELS: Record<SourceType, string> = {
  marketplace: 'Маркетплейс',
  reviews: 'Отзовик',
  classifier: 'Доска объявлений',
  aggregator: 'Агрегатор',
};

export function AdminConsoleView({
  categories,
  sources,
  onRefreshRegistry,
  dest,
  onDestChange,
  minSimilarity,
  onMinSimilarityChange,
  limit,
  onLimitChange,
  adapterStatuses,
  weights,
  onWeightsChange,
  onSaveSettings,
  savingSettings,
  categoriesOnly = false,
}: AdminConsoleViewProps) {
  const [filterCat, setFilterCat] = useState<string>('all');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // Add Source form state
  const [srcName, setSrcName] = useState('');
  const [srcDomain, setSrcDomain] = useState('');
  const [srcCategory, setSrcCategory] = useState(categories[0]?.id ?? 'products');
  const [srcType, setSrcType] = useState<SourceType>('marketplace');
  const [srcParser, setSrcParser] = useState<ParserMode>('gemini_search');
  const [srcColor, setSrcColor] = useState('#005BFF');
  const [srcTemplate, setSrcTemplate] = useState('');
  const [srcPriority, setSrcPriority] = useState(8);
  const [srcNotes, setSrcNotes] = useState('');

  // Add Category form state
  const [catId, setCatId] = useState('');
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [catColor, setCatColor] = useState('#0F766E');

  const handleAddSource = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/sources', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: srcName.trim(),
          domain: srcDomain.trim(),
          category_id: srcCategory,
          source_type: srcType,
          parser_mode: srcParser,
          brand_color: srcColor,
          search_url_template: srcTemplate.trim(),
          priority: srcPriority,
          enabled: true,
          notes: srcNotes.trim(),
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Ошибка добавления площадки');
      setSrcName('');
      setSrcDomain('');
      setSrcTemplate('');
      setSrcNotes('');
      await onRefreshRegistry();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleSource = async (source: SourceRecord) => {
    setError(null);
    const res = await fetch(`/api/admin/sources/${source.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !source.enabled }),
    });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setError(data.error ?? 'Не удалось изменить статус площадки');
      return;
    }
    await onRefreshRegistry();
  };

  const handleDeleteSource = async (id: number) => {
    setError(null);
    const res = await fetch(`/api/admin/sources/${id}`, { method: 'DELETE' });
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      setError(data.error ?? 'Не удалось удалить площадку');
      return;
    }
    await onRefreshRegistry();
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await fetch('/api/admin/categories', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: catId.trim().toLowerCase(),
          name: catName.trim(),
          description: catDesc.trim(),
          accent_color: catColor,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error ?? 'Ошибка создания тематики');
      setCatId('');
      setCatName('');
      setCatDesc('');
      await onRefreshRegistry();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ошибка');
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteCategory = async (id: string) => {
    const response = await fetch(`/api/admin/categories/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const data = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) { setError(data.error ?? 'Не удалось удалить категорию'); return; }
    await onRefreshRegistry();
  };
  const handleToggleCategory = async (id: string, enabled: boolean) => {
    setSaving(true); setError(null);
    try {
      const response = await fetch(`/api/admin/categories/${encodeURIComponent(id)}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ enabled }) });
      const data = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(data.error ?? 'Не удалось изменить видимость категории');
      await onRefreshRegistry();
    } catch (err) { setError(err instanceof Error ? err.message : 'Ошибка изменения видимости'); }
    finally { setSaving(false); }
  };

  const visibleSources =
    filterCat === 'all' ? sources : sources.filter((s) => s.category_id === filterCat);

  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  return (
    <div className="space-y-6">
      {/* Header Banner separating Admin Layer */}
      <section className="rounded-2xl border border-[#CBD5E1] dark:border-[#2B3748] bg-gradient-to-r from-[#0F172A] to-[#1E293B] text-white p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <div className="text-xs font-mono-num text-[#93C5FD]">Слой 2 · Административные настройки</div>
          <h1 className="mt-1 text-xl font-extrabold tracking-tight">
            Реестр площадок, тематик и параметров парсинга
          </h1>
          <p className="mt-1 text-xs text-[#CBD5E1]">
            Любая добавленная категория или площадка (товары, услуги, недвижимость, фриланс, мебель, рестораны, отзовики) сразу участвует в поиске на главном экране.
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs font-mono-num shrink-0">
          <div>
            <span className="text-[#94A3B8]">Тематик: </span>
            <strong className="text-white">{categories.length}</strong>
          </div>
          <div>
            <span className="text-[#94A3B8]">Площадок: </span>
            <strong className="text-white">{sources.length}</strong>
          </div>
          <div>
            <span className="text-[#94A3B8]">Активных: </span>
            <strong className="text-[#4ADE80]">{sources.filter((s) => s.enabled).length}</strong>
          </div>
        </div>
      </section>

      {error && (
        <div className="px-4 py-3 rounded-lg border border-[#FECACA] bg-[#FEF2F2] text-xs font-medium text-[#B91C1C] dark:bg-[#2A1416] dark:border-[#7F1D1D] dark:text-[#F87171]">
          {error}
        </div>
      )}

      {/* Categories & New Source Forms */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {!categoriesOnly && <section className="lg:col-span-7 bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-xl p-5 space-y-4">
          <h2 className="text-base font-bold text-[#111827] dark:text-[#E8EDF3]">
            Добавить площадку или отзовик
          </h2>

          <form onSubmit={handleAddSource} className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <input
              required
              value={srcName}
              onChange={(e) => setSrcName(e.target.value)}
              placeholder="Название (напр. Auto.ru, Мегамаркет, Zoon)"
              className="h-10 px-3 text-xs bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg text-[#111827] dark:text-[#E8EDF3]"
            />
            <input
              required
              value={srcDomain}
              onChange={(e) => setSrcDomain(e.target.value)}
              placeholder="Домен (напр. auto.ru, megamarket.ru)"
              className="h-10 px-3 text-xs font-mono-num bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg text-[#111827] dark:text-[#E8EDF3]"
            />

            <select
              value={srcCategory}
              onChange={(e) => setSrcCategory(e.target.value)}
              className="h-10 px-3 text-xs bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg text-[#111827] dark:text-[#E8EDF3]"
            >
              {categories.map((cat) => (
                <option key={cat.id} value={cat.id}>
                  Тематика: {cat.name}
                </option>
              ))}
            </select>

            <select
              value={srcType}
              onChange={(e) => setSrcType(e.target.value as SourceType)}
              className="h-10 px-3 text-xs bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg text-[#111827] dark:text-[#E8EDF3]"
            >
              <option value="marketplace">Тип: Маркетплейс / магазин</option>
              <option value="reviews">Тип: Сайт отзывов (отзовик)</option>
              <option value="classifier">Тип: Доска объявлений</option>
              <option value="aggregator">Тип: Агрегатор услуг / объектов</option>
            </select>

            <select
              value={srcParser}
              onChange={(e) => setSrcParser(e.target.value as ParserMode)}
              className="h-10 px-3 text-xs bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg text-[#111827] dark:text-[#E8EDF3]"
            >
              <option value="gemini_search">Парсер: Живой метапоиск (Google)</option>
              <option value="wb_direct">Парсер: WB Direct (wbbasket.ru)</option>
              <option value="playwright">Парсер: Локальный Playwright</option>
              <option value="http_json">Парсер: HTTP JSON API</option>
              <option value="api">Парсер: Официальное API</option>
            </select>

            <input
              type="number"
              min={1}
              max={10}
              value={srcPriority}
              onChange={(e) => setSrcPriority(Number(e.target.value))}
              placeholder="Приоритет 1-10"
              className="h-10 px-3 text-xs font-mono-num bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg text-[#111827] dark:text-[#E8EDF3]"
            />

            <input
              value={srcTemplate}
              onChange={(e) => setSrcTemplate(e.target.value)}
              placeholder="Шаблон поиска (необязательно): https://site.ru/?q={query}"
              className="sm:col-span-2 h-10 px-3 text-xs font-mono-num bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg text-[#111827] dark:text-[#E8EDF3]"
            />

            <input
              value={srcNotes}
              onChange={(e) => setSrcNotes(e.target.value)}
              placeholder="Примечание (например: проверка отзывов, регион доставки)"
              className="sm:col-span-2 h-10 px-3 text-xs bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg text-[#111827] dark:text-[#E8EDF3]"
            />

            <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] text-[#5B6472] dark:text-[#8A96A8] mr-1">Цвет бренда:</span>
                {COLOR_SWATCHES.map((sw) => (
                  <button
                    key={sw.hex}
                    type="button"
                    title={sw.label}
                    onClick={() => setSrcColor(sw.hex)}
                    style={{ backgroundColor: sw.hex }}
                    className={`w-5 h-5 rounded-full transition-transform ${
                      srcColor === sw.hex ? 'ring-2 ring-offset-2 ring-[#111827] dark:ring-white scale-110' : ''
                    }`}
                  />
                ))}
              </div>

              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-bold text-white bg-[#005BFF] hover:opacity-95 disabled:opacity-60 rounded-lg transition-opacity"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Добавить площадку</span>
              </button>
            </div>
          </form>
        </section>}

        {/* Add Category (Vertical) Form */}
        <section className={categoriesOnly ? 'lg:col-span-12 bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-xl p-5 space-y-4' : 'lg:col-span-5 bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-xl p-5 space-y-4'}>
          <h2 className="text-base font-bold text-[#111827] dark:text-[#E8EDF3]">
            Тематики (вертикали поиска)
          </h2>

          <form onSubmit={handleAddCategory} className="space-y-2.5">
            <div className="grid grid-cols-2 gap-2.5">
              <input
                required
                value={catId}
                onChange={(e) => setCatId(e.target.value)}
                placeholder="ID (напр. auto, clinics)"
                className="h-9 px-3 text-xs font-mono-num bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg text-[#111827] dark:text-[#E8EDF3]"
              />
              <input
                required
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="Название (напр. Авто)"
                className="h-9 px-3 text-xs bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg text-[#111827] dark:text-[#E8EDF3]"
              />
            </div>
            <input
              value={catDesc}
              onChange={(e) => setCatDesc(e.target.value)}
              placeholder="Короткое описание тематики"
              className="w-full h-9 px-3 text-xs bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg text-[#111827] dark:text-[#E8EDF3]"
            />
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {COLOR_SWATCHES.slice(0, 6).map((sw) => (
                  <button
                    key={sw.hex}
                    type="button"
                    onClick={() => setCatColor(sw.hex)}
                    style={{ backgroundColor: sw.hex }}
                    className={`w-4 h-4 rounded-full ${
                      catColor === sw.hex ? 'ring-2 ring-offset-1 ring-[#111827] dark:ring-white' : ''
                    }`}
                  />
                ))}
              </div>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-semibold text-white bg-[#0F766E] hover:opacity-95 rounded-lg"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Добавить тематику</span>
              </button>
            </div>
          </form>

          <div className="pt-2 border-t border-[#E3E7EE] dark:border-[#222C3A] divide-y divide-[#E3E7EE] dark:divide-[#222C3A] max-h-96 overflow-y-auto">
            {categories.map((cat) => (
              <div key={cat.id} className="py-3 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-[#111827] dark:text-[#E8EDF3]">{cat.name} <span className="font-mono-num text-[11px] font-normal text-[#5B6472] dark:text-[#8A96A8]">({cat.id})</span></div>
                  <div className="text-[11px] text-[#5B6472] dark:text-[#8A96A8] truncate">{cat.description}</div>
                  <div className={`mt-1 text-[10px] font-semibold ${cat.enabled ? 'text-emerald-600' : 'text-slate-400'}`}>{cat.enabled ? 'Показывается на главной' : 'Скрыта с главной'}</div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button type="button" role="switch" aria-checked={cat.enabled} disabled={saving} onClick={() => void handleToggleCategory(cat.id, !cat.enabled)} className={`relative w-10 h-6 rounded-full transition-colors disabled:opacity-50 ${cat.enabled ? 'bg-emerald-500' : 'bg-slate-300 dark:bg-slate-600'}`} aria-label={`${cat.enabled ? 'Скрыть' : 'Показать'} категорию ${cat.name}`}>
                    <span className={`absolute top-1 w-4 h-4 rounded-full bg-white transition-transform ${cat.enabled ? 'translate-x-5' : 'translate-x-1'}`} />
                  </button>
                  {!cat.is_default && <button type="button" onClick={() => void handleDeleteCategory(cat.id)} aria-label={`Удалить категорию ${cat.name}`} className="p-1.5 text-[#5B6472] hover:text-[#DC2626] transition-colors"><Trash2 className="w-3.5 h-3.5" /></button>}
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {!categoriesOnly && <>
      {/* Sources Table */}
      <section className="bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-xl overflow-hidden">
        <div className="px-5 py-3.5 border-b border-[#E3E7EE] dark:border-[#222C3A] flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-[#111827] dark:text-[#E8EDF3]">
            Подключённые площадки ({visibleSources.length})
          </h2>
          <div className="flex flex-wrap items-center gap-1 p-1 bg-[#F1F4F8] dark:bg-[#0E141C] rounded-lg">
            <button
              type="button"
              onClick={() => setFilterCat('all')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                filterCat === 'all'
                  ? 'bg-white dark:bg-[#1A2330] text-[#111827] dark:text-[#E8EDF3] shadow-sm'
                  : 'text-[#5B6472] dark:text-[#8A96A8]'
              }`}
            >
              Все
            </button>
            {categories.map((cat) => (
              <button
                key={cat.id}
                type="button"
                onClick={() => setFilterCat(cat.id)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  filterCat === cat.id
                    ? 'bg-white dark:bg-[#1A2330] text-[#111827] dark:text-[#E8EDF3] shadow-sm'
                    : 'text-[#5B6472] dark:text-[#8A96A8]'
                }`}
              >
                {cat.name}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[820px]">
            <thead>
              <tr className="border-b border-[#E3E7EE] dark:border-[#222C3A] bg-[#F8FAFC] dark:bg-[#0E141C] text-[12px] font-medium text-[#5B6472] dark:text-[#8A96A8]">
                <th className="py-2.5 px-5">Площадка</th>
                <th className="py-2.5 px-3">Домен</th>
                <th className="py-2.5 px-3">Тематика</th>
                <th className="py-2.5 px-3">Тип</th>
                <th className="py-2.5 px-3">Режим</th>
                <th className="py-2.5 px-3 text-right">Приоритет</th>
                <th className="py-2.5 px-5 text-right">Управление</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E3E7EE] dark:divide-[#222C3A] text-xs">
              {visibleSources.map((src) => (
                <tr key={src.id} className={src.enabled ? '' : 'opacity-55'}>
                  <td className="py-2.5 px-5">
                    <MarketplaceLogo
                      marketplace={src.domain}
                      platformName={src.name}
                      brandColor={src.brand_color}
                    />
                  </td>
                  <td className="py-2.5 px-3 font-mono-num text-[#374151] dark:text-[#CBD5E1]">
                    {src.domain}
                  </td>
                  <td className="py-2.5 px-3 text-[#374151] dark:text-[#CBD5E1]">
                    {catMap.get(src.category_id) ?? src.category_id}
                  </td>
                  <td className="py-2.5 px-3 text-[#5B6472] dark:text-[#8A96A8]">
                    {SOURCE_TYPE_LABELS[src.source_type]}
                  </td>
                  <td className="py-2.5 px-3 font-mono-num text-[11px] text-[#5B6472] dark:text-[#8A96A8]">
                    {src.parser_mode}
                  </td>
                  <td className="py-2.5 px-3 text-right font-mono-num text-[#111827] dark:text-[#E8EDF3]">
                    {src.priority}
                  </td>
                  <td className="py-2.5 px-5 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void handleToggleSource(src)}
                        className={`px-2.5 py-1 text-[11px] font-semibold rounded border transition-colors ${
                          src.enabled
                            ? 'border-[#A7F3D0] bg-[#ECFDF5] text-[#15803D] dark:border-[#14532D] dark:bg-[#0D291C] dark:text-[#4ADE80]'
                            : 'border-[#CBD5E1] bg-[#F1F5F9] text-[#475569] dark:border-[#334155] dark:bg-[#17202C] dark:text-[#94A3B8]'
                        }`}
                      >
                        {src.enabled ? 'Включена' : 'Отключена'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSource(src.id)}
                        aria-label={`Удалить ${src.name}`}
                        className="p-1.5 text-[#5B6472] hover:text-[#DC2626] transition-colors"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Low-level parser config & diagnostics */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-5 bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-xl p-5 space-y-4">
          <h3 className="text-sm font-bold text-[#111827] dark:text-[#E8EDF3]">
            Технические параметры парсинга
          </h3>
          <div className="space-y-3">
            <div>
              <label htmlFor="admin-dest" className="block text-xs font-medium text-[#374151] dark:text-[#CBD5E1] mb-1">
                Регион Wildberries (dest)
              </label>
              <select
                id="admin-dest"
                value={WB_REGIONS.some((r) => r.dest === dest) ? dest : 'custom'}
                onChange={(e) => {
                  if (e.target.value !== 'custom') onDestChange(Number(e.target.value));
                }}
                className="w-full h-9 px-3 text-xs bg-[#F8FAFC] dark:bg-[#0E141C] border border-[#D5DCE6] dark:border-[#2B3748] rounded-lg text-[#111827] dark:text-[#E8EDF3]"
              >
                {WB_REGIONS.map((r) => (
                  <option key={r.id} value={r.dest}>
                    {r.city} ({r.dest})
                  </option>
                ))}
              </select>
            </div>
            <div className="rounded-lg border border-[#CBD5E1] dark:border-[#334155] bg-[#F8FAFC] dark:bg-[#0E141C] p-3 text-[11px] leading-relaxed text-[#64748B] dark:text-[#94A3B8]">
              Выбор между прямым подключением (для российского VPS) и прокси (<code>Xray</code> или <code>SCRAPER_PROXY_URL</code>) настраивается выше в блоке «Режим подключения парсеров». Учётные данные прокси не сохраняются в браузере.
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="flex justify-between text-[11px] mb-1">
                  <span>Сходство</span>
                  <span className="font-mono-num">{minSimilarity}%</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={90}
                  step={5}
                  value={minSimilarity}
                  onChange={(e) => onMinSimilarityChange(Number(e.target.value))}
                  className="pq-slider w-full"
                />
              </div>
              <div>
                <div className="flex justify-between text-[11px] mb-1">
                  <span>Лимит выдачи</span>
                  <span className="font-mono-num">{limit}</span>
                </div>
                <input
                  type="range"
                  min={4}
                  max={16}
                  step={1}
                  value={limit}
                  onChange={(e) => onLimitChange(Number(e.target.value))}
                  className="pq-slider w-full"
                />
              </div>
            </div>
          </div>
        </section>

        <section className="lg:col-span-7 bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-xl p-5 space-y-3">
          <h3 className="text-sm font-bold text-[#111827] dark:text-[#E8EDF3]">
            Диагностика последнего опроса
          </h3>
          {adapterStatuses.length === 0 ? (
            <div className="py-8 text-xs text-[#5B6472] dark:text-[#8A96A8]">
              Выполните поиск на главном экране, чтобы увидеть статистику ответа адаптеров.
            </div>
          ) : (
            <div className="divide-y divide-[#E3E7EE] dark:divide-[#222C3A]">
              {adapterStatuses.map((st, idx) => {
                const meta = adapterStateMeta(st.state);
                return (
                  <div key={`${st.marketplace}-${idx}`} className="py-3 space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-[#111827] dark:text-[#E8EDF3]">{st.label}</span>
                      <span className={`font-semibold ${meta.textClass}`}>
                        {meta.label} · {st.latency_ms} мс
                      </span>
                    </div>
                    <p className="text-[11px] text-[#5B6472] dark:text-[#8A96A8]">{st.message}</p>
                    <div className="text-[10px] font-mono-num text-[#64748B]">
                      {st.endpoint_hint} · {formatDateTime(st.checked_at)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      <section className="bg-white dark:bg-[#121821] border border-[#E3E7EE] dark:border-[#222C3A] rounded-xl p-5 space-y-4">
        <div>
          <h3 className="text-sm font-bold text-[#111827] dark:text-[#E8EDF3]">Правила итогового сравнения</h3>
          <p className="mt-1 text-xs text-[#64748B] dark:text-[#94A3B8]">Настройте глобальные параметры поиска. После сохранения они применяются ко всем новым запросам пользователей.</p>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
          {([
            ['price', 'Цена'],
            ['rating', 'Рейтинг (Bayes)'],
            ['delivery', 'Скорость доставки'],
          ] as const).map(([key, label]) => (
            <label key={key} className="space-y-2">
              <span className="flex items-center justify-between text-xs font-semibold text-[#374151] dark:text-[#CBD5E1]">
                {label}<span className="font-mono-num">{weights[key]}%</span>
              </span>
              <input type="range" min={0} max={100} value={weights[key]} onChange={(event) => onWeightsChange({ ...weights, [key]: Number(event.target.value) })} className="pq-slider w-full" />
            </label>
          ))}
        </div>
        <div className="flex justify-end border-t border-[#E3E7EE] dark:border-[#222C3A] pt-4">
          <button type="button" onClick={() => void onSaveSettings()} disabled={savingSettings} className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg bg-[#005BFF] hover:bg-[#0049D8] disabled:opacity-60 text-white text-xs font-bold">
            {savingSettings ? 'Сохраняем…' : 'Сохранить настройки'}
          </button>
        </div>
      </section>
      </>}
    </div>
  );
}

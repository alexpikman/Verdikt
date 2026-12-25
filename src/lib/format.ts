import type { AdapterState, MarketplaceId } from '../../shared/types';

export function formatRub(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value) || value <= 0) return '—';
  return `${new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 }).format(value)} ₽`;
}

export function formatNumber(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—';
  return new Intl.NumberFormat('ru-RU').format(value);
}

export function formatShortDate(iso: string): string {
  try {
    const d = new Date(iso);
    return new Intl.DateTimeFormat('ru-RU', { day: '2-digit', month: 'short' }).format(d);
  } catch {
    return iso;
  }
}

export function formatDateTime(iso: string): string {
  try {
    const d = new Date(iso);
    return new Intl.DateTimeFormat('ru-RU', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(d);
  } catch {
    return iso;
  }
}

export function marketplaceLabel(id: MarketplaceId, fallbackName?: string): string {
  if (fallbackName) return fallbackName;
  const key = id.toLowerCase();
  if (key === 'wildberries') return 'Wildberries';
  if (key === 'ozon') return 'Ozon';
  if (key === 'yandex_market') return 'Яндекс Маркет';
  if (key === 'dns') return 'DNS';
  if (key === 'mvideo') return 'М.Видео';
  if (key === 'citilink') return 'Ситилинк';
  if (key === 'avito') return 'Авито';
  return id;
}

export function marketplaceShort(id: MarketplaceId): string {
  const key = id.toLowerCase();
  if (key === 'wildberries') return 'WB';
  if (key === 'ozon') return 'OZON';
  if (key === 'yandex_market') return 'YM';
  if (key === 'dns') return 'DNS';
  if (key === 'mvideo') return 'МВ';
  if (key === 'citilink') return 'CL';
  if (key === 'avito') return 'AV';
  return id.slice(0, 6).toUpperCase();
}

export function marketplaceTextColor(id: MarketplaceId): string {
  const key = id.toLowerCase();
  if (key === 'wildberries') return 'text-[#A20E8A] dark:text-[#E879F9]';
  if (key === 'ozon') return 'text-[#005BFF] dark:text-[#60A5FA]';
  if (key === 'yandex_market') return 'text-[#B45309] dark:text-[#FBBF24]';
  if (key === 'dns' || key === 'citilink') return 'text-[#C2410C] dark:text-[#FB923C]';
  if (key === 'mvideo') return 'text-[#B91C1C] dark:text-[#F87171]';
  return 'text-[#0F766E] dark:text-[#2DD4BF]';
}

export function adapterStateMeta(state: AdapterState): {
  label: string;
  textClass: string;
  bgClass: string;
  borderClass: string;
} {
  switch (state) {
    case 'ok':
      return {
        label: 'Живые данные',
        textClass: 'text-[#15803D] dark:text-[#4ADE80]',
        bgClass: 'bg-[#ECFDF5] dark:bg-[#0D291C]',
        borderClass: 'border-[#A7F3D0] dark:border-[#14532D]',
      };
    case 'antibot_blocked':
      return {
        label: 'Антибот / 403',
        textClass: 'text-[#B91C1C] dark:text-[#F87171]',
        bgClass: 'bg-[#FEF2F2] dark:bg-[#2A1416]',
        borderClass: 'border-[#FECACA] dark:border-[#7F1D1D]',
      };
    case 'http_error':
      return {
        label: 'Ошибка HTTP',
        textClass: 'text-[#B91C1C] dark:text-[#F87171]',
        bgClass: 'bg-[#FEF2F2] dark:bg-[#2A1416]',
        borderClass: 'border-[#FECACA] dark:border-[#7F1D1D]',
      };
    case 'timeout':
      return {
        label: 'Таймаут',
        textClass: 'text-[#C2410C] dark:text-[#FB923C]',
        bgClass: 'bg-[#FFF7ED] dark:bg-[#2A1A10]',
        borderClass: 'border-[#FED7AA] dark:border-[#7C2D12]',
      };
    case 'not_configured':
      return {
        label: 'Не настроен',
        textClass: 'text-[#475569] dark:text-[#94A3B8]',
        bgClass: 'bg-[#F1F5F9] dark:bg-[#17202C]',
        borderClass: 'border-[#CBD5E1] dark:border-[#334155]',
      };
    case 'runtime_unavailable':
      return {
        label: 'Нужен Playwright',
        textClass: 'text-[#B45309] dark:text-[#FBBF24]',
        bgClass: 'bg-[#FFFBEB] dark:bg-[#2B200D]',
        borderClass: 'border-[#FDE68A] dark:border-[#78350F]',
      };
    default:
      return {
        label: 'Ошибка',
        textClass: 'text-[#B91C1C] dark:text-[#F87171]',
        bgClass: 'bg-[#FEF2F2] dark:bg-[#2A1416]',
        borderClass: 'border-[#FECACA] dark:border-[#7F1D1D]',
      };
  }
}

export function safeHref(url: string): string {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return '#';
  } catch {
    return '#';
  }
}

import type { MarketplaceId } from '../../shared/types';

interface MarketplaceLogoProps {
  marketplace: MarketplaceId;
  platformName?: string;
  brandColor?: string;
  compact?: boolean;
}

const KNOWN_COLOR_CLASSES: Record<string, { bg: string; text: string; row: string; rowSelected: string }> = {
  '#CB11AB': {
    bg: 'bg-[#CB11AB]',
    text: 'text-[#A20E8A] dark:text-[#E879F9]',
    row: 'bg-[#CB11AB]/[0.05] hover:bg-[#CB11AB]/[0.095] dark:bg-[#CB11AB]/[0.09] dark:hover:bg-[#CB11AB]/[0.15]',
    rowSelected: 'bg-[#CB11AB]/[0.13] dark:bg-[#CB11AB]/[0.22]',
  },
  '#005BFF': {
    bg: 'bg-[#005BFF]',
    text: 'text-[#005BFF] dark:text-[#60A5FA]',
    row: 'bg-[#005BFF]/[0.05] hover:bg-[#005BFF]/[0.095] dark:bg-[#005BFF]/[0.10] dark:hover:bg-[#005BFF]/[0.16]',
    rowSelected: 'bg-[#005BFF]/[0.13] dark:bg-[#005BFF]/[0.22]',
  },
  '#EAB308': {
    bg: 'bg-[#FFCC00]',
    text: 'text-[#B45309] dark:text-[#FBBF24]',
    row: 'bg-[#FFCC00]/[0.07] hover:bg-[#FFCC00]/[0.13] dark:bg-[#EAB308]/[0.09] dark:hover:bg-[#EAB308]/[0.15]',
    rowSelected: 'bg-[#FFCC00]/[0.18] dark:bg-[#EAB308]/[0.22]',
  },
  '#F97316': {
    bg: 'bg-[#F97316]',
    text: 'text-[#C2410C] dark:text-[#FB923C]',
    row: 'bg-[#F97316]/[0.05] hover:bg-[#F97316]/[0.10] dark:bg-[#F97316]/[0.09] dark:hover:bg-[#F97316]/[0.15]',
    rowSelected: 'bg-[#F97316]/[0.14] dark:bg-[#F97316]/[0.22]',
  },
  '#0EA5E9': {
    bg: 'bg-[#0EA5E9]',
    text: 'text-[#0369A1] dark:text-[#38BDF8]',
    row: 'bg-[#0EA5E9]/[0.05] hover:bg-[#0EA5E9]/[0.10] dark:bg-[#0EA5E9]/[0.09] dark:hover:bg-[#0EA5E9]/[0.15]',
    rowSelected: 'bg-[#0EA5E9]/[0.14] dark:bg-[#0EA5E9]/[0.22]',
  },
  '#16A34A': {
    bg: 'bg-[#16A34A]',
    text: 'text-[#15803D] dark:text-[#4ADE80]',
    row: 'bg-[#16A34A]/[0.05] hover:bg-[#16A34A]/[0.10] dark:bg-[#16A34A]/[0.09] dark:hover:bg-[#16A34A]/[0.15]',
    rowSelected: 'bg-[#16A34A]/[0.14] dark:bg-[#16A34A]/[0.22]',
  },
  '#DC2626': {
    bg: 'bg-[#DC2626]',
    text: 'text-[#B91C1C] dark:text-[#F87171]',
    row: 'bg-[#DC2626]/[0.045] hover:bg-[#DC2626]/[0.09] dark:bg-[#DC2626]/[0.09] dark:hover:bg-[#DC2626]/[0.15]',
    rowSelected: 'bg-[#DC2626]/[0.13] dark:bg-[#DC2626]/[0.22]',
  },
  '#E11D48': {
    bg: 'bg-[#E11D48]',
    text: 'text-[#BE123C] dark:text-[#FB7185]',
    row: 'bg-[#E11D48]/[0.045] hover:bg-[#E11D48]/[0.09] dark:bg-[#E11D48]/[0.09] dark:hover:bg-[#E11D48]/[0.15]',
    rowSelected: 'bg-[#E11D48]/[0.13] dark:bg-[#E11D48]/[0.22]',
  },
  '#7C3AED': {
    bg: 'bg-[#7C3AED]',
    text: 'text-[#6D28D9] dark:text-[#C4B5FD]',
    row: 'bg-[#7C3AED]/[0.045] hover:bg-[#7C3AED]/[0.09] dark:bg-[#7C3AED]/[0.09] dark:hover:bg-[#7C3AED]/[0.15]',
    rowSelected: 'bg-[#7C3AED]/[0.13] dark:bg-[#7C3AED]/[0.22]',
  },
  '#0F766E': {
    bg: 'bg-[#0F766E]',
    text: 'text-[#0F766E] dark:text-[#2DD4BF]',
    row: 'bg-[#0F766E]/[0.05] hover:bg-[#0F766E]/[0.10] dark:bg-[#0F766E]/[0.10] dark:hover:bg-[#0F766E]/[0.16]',
    rowSelected: 'bg-[#0F766E]/[0.14] dark:bg-[#0F766E]/[0.22]',
  },
  '#DB2777': {
    bg: 'bg-[#DB2777]',
    text: 'text-[#BE185D] dark:text-[#F472B6]',
    row: 'bg-[#DB2777]/[0.045] hover:bg-[#DB2777]/[0.09] dark:bg-[#DB2777]/[0.09] dark:hover:bg-[#DB2777]/[0.15]',
    rowSelected: 'bg-[#DB2777]/[0.13] dark:bg-[#DB2777]/[0.22]',
  },
  '#0284C7': {
    bg: 'bg-[#0284C7]',
    text: 'text-[#0369A1] dark:text-[#38BDF8]',
    row: 'bg-[#0284C7]/[0.05] hover:bg-[#0284C7]/[0.10] dark:bg-[#0284C7]/[0.09] dark:hover:bg-[#0284C7]/[0.15]',
    rowSelected: 'bg-[#0284C7]/[0.14] dark:bg-[#0284C7]/[0.22]',
  },
};

function resolvePalette(marketplace: string, brandColor?: string) {
  const m = marketplace.toLowerCase();
  if (m === 'wildberries') return KNOWN_COLOR_CLASSES['#CB11AB'];
  if (m === 'ozon') return KNOWN_COLOR_CLASSES['#005BFF'];
  if (m === 'yandex_market' || m.includes('yandex')) return KNOWN_COLOR_CLASSES['#EAB308'];
  if (m.includes('dns')) return KNOWN_COLOR_CLASSES['#F97316'];
  if (m.includes('mvideo') || m.includes('м.видео') || m.includes('мвидео')) return KNOWN_COLOR_CLASSES['#DC2626'];
  if (m.includes('citilink') || m.includes('ситилинк')) return KNOWN_COLOR_CLASSES['#F97316'];
  if (m.includes('avito') || m.includes('авито')) return KNOWN_COLOR_CLASSES['#0EA5E9'];
  if (m.includes('otzovik') || m.includes('отзовик') || m.includes('2gis') || m.includes('домклик') || m.includes('kwork')) {
    return KNOWN_COLOR_CLASSES['#16A34A'];
  }
  if (m.includes('profi') || m.includes('профи') || m.includes('hoff')) return KNOWN_COLOR_CLASSES['#DC2626'];
  if (m.includes('hh') || m.includes('headhunter') || m.includes('restoclub')) return KNOWN_COLOR_CLASSES['#E11D48'];
  if (m.includes('cian') || m.includes('циан')) return KNOWN_COLOR_CLASSES['#005BFF'];
  if (m.includes('irecommend')) return KNOWN_COLOR_CLASSES['#DB2777'];
  if (brandColor && KNOWN_COLOR_CLASSES[brandColor.toUpperCase()]) {
    return KNOWN_COLOR_CLASSES[brandColor.toUpperCase()];
  }
  return KNOWN_COLOR_CLASSES['#0F766E'];
}

export function MarketplaceLogo({
  marketplace,
  platformName,
  brandColor,
  compact = false,
}: MarketplaceLogoProps) {
  const key = marketplace.toLowerCase();
  const displayName =
    platformName ??
    (key === 'wildberries'
      ? 'Wildberries'
      : key === 'ozon'
        ? 'OZON'
        : key === 'yandex_market'
          ? 'Я.Маркет'
          : marketplace);

  if (key === 'wildberries') {
    return (
      <span className="inline-flex items-center gap-2 whitespace-nowrap shrink-0">
        <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden="true" className="shrink-0">
          <defs>
            <linearGradient id="wbLogoVerdikt" x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#CB11AB" />
              <stop offset="100%" stopColor="#7B1FA2" />
            </linearGradient>
          </defs>
          <rect width="32" height="32" rx="8" fill="url(#wbLogoVerdikt)" />
          <text x="16" y="20.5" textAnchor="middle" fill="#FFFFFF" fontSize="12.5" fontWeight="800" fontFamily="Manrope, sans-serif">
            WB
          </text>
        </svg>
        {!compact && <span className="text-xs font-bold text-[#A20E8A] dark:text-[#E879F9]">Wildberries</span>}
      </span>
    );
  }

  if (key === 'ozon') {
    return (
      <span className="inline-flex items-center gap-2 whitespace-nowrap shrink-0">
        <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden="true" className="shrink-0">
          <rect width="32" height="32" rx="8" fill="#005BFF" />
          <circle cx="16" cy="16" r="7.5" stroke="#FFFFFF" strokeWidth="3.2" />
        </svg>
        {!compact && <span className="text-xs font-extrabold tracking-wide text-[#005BFF] dark:text-[#60A5FA]">OZON</span>}
      </span>
    );
  }

  if (key === 'yandex_market') {
    return (
      <span className="inline-flex items-center gap-2 whitespace-nowrap shrink-0">
        <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden="true" className="shrink-0">
          <rect width="32" height="32" rx="8" fill="#FFCC00" />
          <path d="M8.5 22V10.5h3.2l4.3 6.8 4.3-6.8h3.2V22h-3.1v-6.3L16 22l-4.4-6.3V22H8.5Z" fill="#111827" />
        </svg>
        {!compact && <span className="text-xs font-bold text-[#B45309] dark:text-[#FBBF24]">Я.Маркет</span>}
      </span>
    );
  }

  if (key === 'dns') {
    return (
      <span className="inline-flex items-center gap-2 whitespace-nowrap shrink-0">
        <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden="true" className="shrink-0">
          <rect width="32" height="32" rx="8" fill="#F97316" />
          <text x="16" y="20" textAnchor="middle" fill="#FFFFFF" fontSize="10.5" fontWeight="800" fontFamily="Manrope, sans-serif">
            DNS
          </text>
        </svg>
        {!compact && <span className="text-xs font-bold text-[#C2410C] dark:text-[#FB923C]">DNS</span>}
      </span>
    );
  }

  if (key === 'mvideo') {
    return (
      <span className="inline-flex items-center gap-2 whitespace-nowrap shrink-0">
        <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden="true" className="shrink-0">
          <rect width="32" height="32" rx="8" fill="#DC2626" />
          <text x="16" y="20.5" textAnchor="middle" fill="#FFFFFF" fontSize="12" fontWeight="800" fontFamily="Manrope, sans-serif">
            МВ
          </text>
        </svg>
        {!compact && <span className="text-xs font-bold text-[#B91C1C] dark:text-[#F87171]">М.Видео</span>}
      </span>
    );
  }

  if (key === 'citilink') {
    return (
      <span className="inline-flex items-center gap-2 whitespace-nowrap shrink-0">
        <svg width="28" height="28" viewBox="0 0 32 32" fill="none" aria-hidden="true" className="shrink-0">
          <rect width="32" height="32" rx="8" fill="#EA580C" />
          <text x="16" y="20.5" textAnchor="middle" fill="#FFFFFF" fontSize="11.5" fontWeight="800" fontFamily="Manrope, sans-serif">
            CL
          </text>
        </svg>
        {!compact && <span className="text-xs font-bold text-[#C2410C] dark:text-[#FB923C]">Ситилинк</span>}
      </span>
    );
  }

  const palette = resolvePalette(marketplace, brandColor);
  const initials = displayName
    .replace(/[^a-zA-Zа-яА-ЯёЁ0-9]/g, '')
    .slice(0, 2)
    .toUpperCase() || 'VP';
  const isYellow = brandColor?.toUpperCase() === '#EAB308' || palette.bg === 'bg-[#FFCC00]';

  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap shrink-0">
      <span
        className={`w-7 h-7 rounded-lg inline-flex items-center justify-center text-[11px] font-extrabold shrink-0 ${palette.bg} ${isYellow ? 'text-[#111827]' : 'text-white'}`}
      >
        {initials}
      </span>
      {!compact && <span className={`text-xs font-bold ${palette.text}`}>{displayName}</span>}
    </span>
  );
}

export function marketplaceRowTint(
  marketplace: MarketplaceId,
  selected: boolean,
  brandColor?: string,
): string {
  const palette = resolvePalette(marketplace, brandColor);
  return selected ? palette.rowSelected : palette.row;
}

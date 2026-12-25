export interface RegionOption {
  id: string;
  city: string;
  region: string;
  dest: number;
}

/**
 * Real Wildberries delivery destination (dest) codes for major cities.
 */
export const WB_REGIONS: RegionOption[] = [
  { id: 'msk', city: 'Москва', region: 'ЦФО', dest: -1257786 },
  { id: 'spb', city: 'Санкт-Петербург', region: 'СЗФО', dest: -1192004 },
  { id: 'kzn', city: 'Казань', region: 'ПФО', dest: -2133466 },
  { id: 'ekb', city: 'Екатеринбург', region: 'УФО', dest: -1113276 },
  { id: 'nsk', city: 'Новосибирск', region: 'СФО', dest: -364763 },
  { id: 'krd', city: 'Краснодар', region: 'ЮФО', dest: 12358062 },
  { id: 'nng', city: 'Нижний Новгород', region: 'ПФО', dest: -1216601 },
  { id: 'rnd', city: 'Ростов-на-Дону', region: 'ЮФО', dest: -1257795 },
  { id: 'smr', city: 'Самара', region: 'ПФО', dest: -1257788 },
  { id: 'ufa', city: 'Уфа', region: 'ПФО', dest: -1257789 },
  { id: 'vrn', city: 'Воронеж', region: 'ЦФО', dest: -1029256 },
  { id: 'che', city: 'Челябинск', region: 'УФО', dest: -1113274 },
  { id: 'prm', city: 'Пермь', region: 'ПФО', dest: -1257790 },
  { id: 'krs', city: 'Красноярск', region: 'СФО', dest: -1257792 },
  { id: 'vlg', city: 'Волгоград', region: 'ЮФО', dest: -1257796 },
  { id: 'vvo', city: 'Владивосток', region: 'ДФО', dest: -5818883 },
  { id: 'kgd', city: 'Калининград', region: 'СЗФО', dest: -1257798 },
  { id: 'minsk', city: 'Минск', region: 'Беларусь', dest: -59202 },
];

export function findRegionByDest(dest: number): RegionOption | undefined {
  return WB_REGIONS.find((r) => r.dest === dest);
}

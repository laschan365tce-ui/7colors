import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { extname, join, resolve } from 'node:path';
import {
  deriveSetCode,
  parseCardAbilitiesFromText,
  parseDeckRules,
  type CardRecord,
  type EffectImplStatus,
} from '../engine/cardAbilities.ts';
import { EFFECT_REGISTRY } from '../engine/effects/index.ts';
import {
  getAllCardRecords,
  replaceCardDatabase,
} from '../engine/starterCards.ts';

let customDataDir: string | null = null;

export function setCardDataDir(dir: string): void {
  customDataDir = dir;
}

export function getCardDataDir(): string {
  return (
    customDataDir ??
    process.env.SEVEN_COLORS_DATA_DIR ??
    join(process.cwd(), 'data')
  );
}

function getOfficialDir(): string {
  return join(getCardDataDir(), 'cards', 'official');
}

function getCustomFile(): string {
  return join(getCardDataDir(), 'cards', 'custom.json');
}

/**
 * 開発時（リポジトリ直下）は public/cards に保存して Vite でも即配信できるようにする。
 * 配布版（userData 指定時）は dataDir/cards/images に保存する。
 */
export function getWritableImageDir(): string {
  if (!customDataDir) {
    const publicCards = join(process.cwd(), 'public', 'cards');
    if (existsSync(join(process.cwd(), 'public'))) {
      return publicCards;
    }
  }
  return join(getCardDataDir(), 'cards', 'images');
}

export function resolveCardImageFile(
  filename: string,
  staticDir?: string,
): string | null {
  const safeName = filename.replace(/^\/+/, '');
  if (!safeName || safeName.includes('..') || safeName.includes('/') || safeName.includes('\\')) {
    return null;
  }
  const candidates = [
    join(getCardDataDir(), 'cards', 'images', safeName),
    join(process.cwd(), 'public', 'cards', safeName),
    ...(staticDir ? [join(staticDir, 'cards', safeName)] : []),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  return null;
}

export function resolveMobileCardImageFile(
  filename: string,
  staticDir?: string,
): string | null {
  const safeName = filename.replace(/^\/+/, '');
  if (!safeName || safeName.includes('..') || safeName.includes('/') || safeName.includes('\\')) {
    return null;
  }
  const candidates = [
    join(process.cwd(), 'public', 'cards_mobile', safeName),
    ...(staticDir ? [join(staticDir, 'cards_mobile', safeName)] : []),
  ];
  for (const p of candidates) {
    if (existsSync(p)) return p;
  }
  // Fallback to full-size card image if mobile WebP hasn't been generated yet
  const stem = safeName.replace(/\.webp$/i, '');
  for (const ext of ['.png', '.jpg', '.jpeg', '.webp']) {
    const fallback = resolveCardImageFile(`${stem}${ext}`, staticDir);
    if (fallback) return fallback;
  }
  return null;
}

// gameEngine.ts / App.tsx 側で直接ハンドルされている常在・誘発・防御効果カードID
const ENGINE_HANDLED_CARD_IDS = new Set<string>([
  'NJ-SD01-002',
  'NJ-SD01-009',
  'NJ-SD01-011',
  'NJ-SD01-012',
  'NJ-SD02-006',
  'NJ-SD02-011',
  'NJ-SD02-012',
  'NJ-SD03-012',
  'NJ-SD03-013',
  'NJ-SD04-005',
  'NJ-SD04-009',
  'NJ-SD04-011',
  'NJ-SD04-013',
  'NJ-SD04-016',
  'NJ-BP01-002',
  'NJ-BP01-006',
  'NJ-BP01-015',
  'NJ-BP01-019',
  'NJ-BP01-021',
  'NJ-BP01-025',
  'NJ-BP01-029',
  'NJ-BP01-030',
  'NJ-BP01-035',
  'NJ-BP01-045',
  'NJ-BP01-048',
  'NJ-BP01-068',
  'NJ-BP01-072',
  'NJ-BP01-075',
  'NJ-BP01-076',
  'NJ-BP01-078',
  'NJ-BP01-083',
  'NJ-BP01-085',
  'NJ-BP01-089',
  'NJ-BP01-091',
  'NJ-BP01-095',
  'NJ-BP01-097',
  'NJ-BP01-101',
  'NJ-BP01-103',
  'NJ-BP01-106',
  'NJ-BP01-107',
  'NJ-BP01-108',
  'NJ-BP01-113',
]);

export function getCardImplStatus(rec: CardRecord): EffectImplStatus {
  const abilities =
    rec.abilities ?? parseCardAbilitiesFromText(rec.text ?? '', rec.type);
  if (abilities.length === 0) {
    return 'vanilla';
  }
  if (abilities.some((a) => Array.isArray(a.actions) && a.actions.length > 0)) {
    return 'implemented';
  }
  if (EFFECT_REGISTRY[rec.cardNumber] || ENGINE_HANDLED_CARD_IDS.has(rec.cardNumber)) {
    return 'implemented';
  }
  // ブロッカー・SPコールのみで構成されるカードは共通エンジンで自動対応済み
  const onlyBuiltInKeywords = abilities.every(
    (a) =>
      a.keywords.length > 0 &&
      a.keywords.every((k) => k === 'blocker' || k === 'sp_call'),
  );
  if (onlyBuiltInKeywords) {
    return 'implemented';
  }
  return 'unimplemented';
}

function readJsonArraySafe(filePath: string): CardRecord[] {
  try {
    if (!existsSync(filePath)) return [];
    const parsed = JSON.parse(readFileSync(filePath, 'utf-8'));
    return Array.isArray(parsed) ? (parsed as CardRecord[]) : [];
  } catch {
    return [];
  }
}

export function loadOfficialRecords(): CardRecord[] {
  const officialMap = new Map<string, CardRecord>();

  // 1. 同梱（初期バンドル）を土台にする（Electron配布版で dataDir/cards/official が空でも動く）
  for (const rec of getAllCardRecords()) {
    if (rec.source !== 'custom') {
      officialMap.set(rec.cardNumber, rec);
    }
  }

  // 2. ディスク上の official/*.json があれば優先読み込み
  const dir = getOfficialDir();
  if (existsSync(dir)) {
    const files = readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .sort((a, b) => a.localeCompare(b));
    if (files.length > 0) {
      officialMap.clear();
      for (const file of files) {
        const list = readJsonArraySafe(join(dir, file));
        for (const rec of list) {
          if (rec?.cardNumber) {
            officialMap.set(rec.cardNumber, { ...rec, source: 'official' });
          }
        }
      }
    }
  }

  return Array.from(officialMap.values()).sort((a, b) =>
    a.cardNumber.localeCompare(b.cardNumber),
  );
}

export function loadCustomRecords(): CardRecord[] {
  return readJsonArraySafe(getCustomFile());
}

function saveCustomRecords(records: CardRecord[]): void {
  const file = getCustomFile();
  mkdirSync(resolve(file, '..'), { recursive: true });
  const sorted = [...records].sort((a, b) =>
    a.cardNumber.localeCompare(b.cardNumber),
  );
  writeFileSync(file, JSON.stringify(sorted, null, 2) + '\n', 'utf-8');
}

export function saveOfficialRecordsBySet(records: CardRecord[]): string[] {
  const dir = getOfficialDir();
  mkdirSync(dir, { recursive: true });

  const bySet = new Map<string, CardRecord[]>();
  for (const rec of records) {
    const code = (rec.setCode || deriveSetCode(rec.cardNumber)).replace(/[^A-Z0-9_-]/gi, '_');
    const list = bySet.get(code) ?? [];
    list.push({ ...rec, setCode: code, source: 'official' });
    bySet.set(code, list);
  }

  const writtenSets: string[] = [];
  for (const [setCode, list] of bySet.entries()) {
    list.sort((a, b) => a.cardNumber.localeCompare(b.cardNumber));
    writeFileSync(
      join(dir, `${setCode}.json`),
      JSON.stringify(list, null, 2) + '\n',
      'utf-8',
    );
    writtenSets.push(setCode);
  }
  writtenSets.sort((a, b) => a.localeCompare(b));
  syncServerCardDatabase();
  return writtenSets;
}

export interface ManagedCardEntry {
  record: CardRecord;
  implStatus: EffectImplStatus;
  hasOfficialBase: boolean;
  isOverridden: boolean;
}

export interface CardCatalogResponse {
  cards: CardRecord[];
  entries: ManagedCardEntry[];
  sets: string[];
}

export function loadCardCatalog(): CardCatalogResponse {
  const officialList = loadOfficialRecords();
  const customList = loadCustomRecords();

  const officialMap = new Map<string, CardRecord>();
  for (const rec of officialList) {
    officialMap.set(rec.cardNumber, rec);
  }

  const mergedMap = new Map<string, CardRecord>(officialMap);
  const customMap = new Map<string, CardRecord>();
  for (const rec of customList) {
    if (!rec?.cardNumber) continue;
    customMap.set(rec.cardNumber, rec);
    if (rec.deleted) {
      mergedMap.delete(rec.cardNumber);
    } else {
      mergedMap.set(rec.cardNumber, rec);
    }
  }

  const cards = Array.from(mergedMap.values()).sort((a, b) =>
    a.cardNumber.localeCompare(b.cardNumber),
  );

  const entries: ManagedCardEntry[] = cards.map((record) => ({
    record,
    implStatus: getCardImplStatus(record),
    hasOfficialBase: officialMap.has(record.cardNumber),
    isOverridden: customMap.has(record.cardNumber),
  }));

  const setCodes = Array.from(
    new Set(cards.map((c) => c.setCode || deriveSetCode(c.cardNumber))),
  ).sort((a, b) => a.localeCompare(b));

  return { cards, entries, sets: setCodes };
}

export function syncServerCardDatabase(): CardCatalogResponse {
  const catalog = loadCardCatalog();
  replaceCardDatabase(catalog.cards);
  return catalog;
}

export function normalizeIncomingCardRecord(input: Partial<CardRecord>): CardRecord {
  const cardNumber = String(input.cardNumber ?? '').trim();
  if (!cardNumber) {
    throw new Error('cardNumber は必須です');
  }
  const name = String(input.name ?? '').trim();
  if (!name) {
    throw new Error('カード名は必須です');
  }
  const typeRaw = String(input.type ?? 'LIVER').toUpperCase();
  const type =
    typeRaw === 'CHANNEL' || typeRaw === 'LIVER' || typeRaw === 'EVENT' || typeRaw === 'STAGE'
      ? typeRaw
      : 'LIVER';
  const rarity = String(input.rarity ?? 'N').trim() || 'N';
  const text = String(input.text ?? '');
  const setCode = String(input.setCode ?? '').trim() || deriveSetCode(cardNumber);
  const cardClasses =
    Array.isArray(input.cardClasses) && input.cardClasses.length > 0
      ? input.cardClasses
      : undefined;
  const cardClass = cardClasses?.[0] ?? input.cardClass ?? 'sol';
  const abilities = Array.isArray(input.abilities)
    ? input.abilities
    : parseCardAbilitiesFromText(text, type);
  const deckRules = input.deckRules ?? parseDeckRules(text, rarity);

  return {
    cardNumber,
    setCode,
    product: String(input.product ?? '').trim(),
    rarity,
    type,
    name,
    cardClass,
    ...(cardClasses ? { cardClasses } : {}),
    level:
      input.level === null || input.level === undefined || Number.isNaN(Number(input.level))
        ? null
        : Number(input.level),
    power:
      input.power === null || input.power === undefined || Number.isNaN(Number(input.power))
        ? null
        : Number(input.power),
    colors: Array.isArray(input.colors) ? input.colors : [],
    triggerColors: Array.isArray(input.triggerColors) ? input.triggerColors : [],
    tags: Array.isArray(input.tags)
      ? input.tags.map((t) => String(t).trim()).filter(Boolean)
      : [],
    text,
    ...(input.flavorText ? { flavorText: String(input.flavorText) } : {}),
    illustrator: input.illustrator ? String(input.illustrator).trim() : null,
    deckRules,
    abilities,
    ...(Array.isArray(input.variants) && input.variants.length > 0
      ? { variants: input.variants }
      : {}),
    ...(input.imageExt ? { imageExt: String(input.imageExt) } : {}),
    source: 'custom',
    updatedAt: new Date().toISOString(),
  };
}

export function upsertCustomCard(input: Partial<CardRecord>): CardCatalogResponse {
  const normalized = normalizeIncomingCardRecord(input);
  const list = loadCustomRecords().filter(
    (c) => c.cardNumber !== normalized.cardNumber,
  );
  list.push(normalized);
  saveCustomRecords(list);
  return syncServerCardDatabase();
}

export function deleteCard(cardNumber: string): CardCatalogResponse {
  const id = cardNumber.trim();
  const officialExists = loadOfficialRecords().some((c) => c.cardNumber === id);
  const list = loadCustomRecords().filter((c) => c.cardNumber !== id);
  if (officialExists) {
    // 公式カードは削除フラグ（tombstone）としてcustom側に残す
    list.push({
      cardNumber: id,
      setCode: deriveSetCode(id),
      product: '',
      rarity: 'N',
      type: 'LIVER',
      name: id,
      cardClass: 'sol',
      level: null,
      power: null,
      colors: [],
      triggerColors: [],
      tags: [],
      text: '',
      illustrator: null,
      deckRules: { upperLimit: 4, limitedSameTag: false, limitedTag: null },
      abilities: [],
      source: 'custom',
      deleted: true,
      updatedAt: new Date().toISOString(),
    });
  }
  saveCustomRecords(list);
  return syncServerCardDatabase();
}

export function resetCustomOverride(cardNumber: string): CardCatalogResponse {
  const id = cardNumber.trim();
  const list = loadCustomRecords().filter((c) => c.cardNumber !== id);
  saveCustomRecords(list);
  return syncServerCardDatabase();
}

export function saveUploadedCardImage(
  managementNo: string,
  dataUrl: string,
): { fileName: string; imageUrl: string; ext: string } {
  const safeId = managementNo.trim().replace(/[^A-Za-z0-9_-]/g, '');
  if (!safeId) {
    throw new Error('管理番号が不正です');
  }
  const m = dataUrl.match(/^data:image\/(png|webp|jpeg|jpg);base64,(.+)$/i);
  if (!m?.[1] || !m?.[2]) {
    throw new Error('PNG / WebP / JPEG のデータURLを指定してください');
  }
  const rawExt = m[1].toLowerCase();
  const ext = rawExt === 'jpeg' ? 'jpg' : rawExt;
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 10 * 1024 * 1024) {
    throw new Error('画像サイズは10MB以下にしてください');
  }

  const outDir = getWritableImageDir();
  mkdirSync(outDir, { recursive: true });
  const fileName = `${safeId}.${ext}`;
  writeFileSync(join(outDir, fileName), buf);
  const imageUrl = `/cards/${fileName}?t=${Date.now()}`;
  return { fileName, imageUrl, ext: extname(fileName).slice(1) };
}

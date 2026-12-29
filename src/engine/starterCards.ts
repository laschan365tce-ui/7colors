import rawCards from '../../data/cards.json' with { type: 'json' };
import rawVariants from '../../data/card_variants.json' with { type: 'json' };
import {
  deriveSetCode,
  parseCardAbilitiesFromText,
  parseDeckRules,
  type CardRecord,
} from './cardAbilities.ts';
import {
  CODE_TO_COLOR,
  type CardClass,
  type CardDefinition,
  type CardType,
  type CardVariant,
  type SevenColor,
  type StarterDeckInfo,
} from './types.ts';

interface RawCardJson {
  cardNumber: string;
  rarity: string;
  type: string;
  name: string;
  cardClass: string;
  cardClasses?: string[];
  level: number | null;
  power: number | null;
  colors: string[];
  triggerColors: string[];
  tags: string[];
  text: string;
  flavorText?: string;
  illustrator: string | null;
  setCode?: string;
  product?: string;
  imageExt?: string;
}

function mapColors(codes: string[]): SevenColor[] {
  const result: SevenColor[] = [];
  for (const code of codes) {
    const mapped = CODE_TO_COLOR[code.toUpperCase()];
    if (mapped) result.push(mapped);
  }
  return result;
}

function mapType(raw: string): CardType {
  const lower = raw.toLowerCase();
  if (lower === 'channel' || lower === 'liver' || lower === 'event' || lower === 'stage') {
    return lower;
  }
  return 'liver';
}

function mapRawTypeUpper(raw: string): 'CHANNEL' | 'LIVER' | 'EVENT' | 'STAGE' {
  const upper = raw.toUpperCase();
  if (upper === 'CHANNEL' || upper === 'LIVER' || upper === 'EVENT' || upper === 'STAGE') {
    return upper;
  }
  return 'LIVER';
}

export function legacyRawToCardRecord(
  raw: RawCardJson,
  variantsMap: Record<string, CardVariant[]>,
): CardRecord {
  const variants = variantsMap[raw.cardNumber] ?? [
    {
      managementNo: raw.cardNumber,
      rarity: raw.rarity,
      illustrator: raw.illustrator ?? null,
      product: raw.product ?? '',
      isDefault: true,
    },
  ];
  const defaultVariant = variants.find((v) => v.isDefault) ?? variants[0]!;
  const type = mapRawTypeUpper(raw.type);
  const text = raw.text ?? '';
  const deckRules = parseDeckRules(text, raw.rarity);
  const abilities = parseCardAbilitiesFromText(text, type);
  const cardClass = (raw.cardClass || 'sol') as CardClass;
  const cardClasses =
    raw.cardClasses && raw.cardClasses.length > 0
      ? (raw.cardClasses as CardClass[])
      : undefined;

  return {
    cardNumber: raw.cardNumber,
    setCode: raw.setCode || deriveSetCode(raw.cardNumber),
    product: raw.product || defaultVariant.product || '',
    rarity: raw.rarity,
    type,
    name: raw.name,
    cardClass,
    ...(cardClasses ? { cardClasses } : {}),
    level: raw.level ?? null,
    power: raw.power ?? null,
    colors: raw.colors ?? [],
    triggerColors: raw.triggerColors ?? [],
    tags: raw.tags ?? [],
    text,
    ...(raw.flavorText ? { flavorText: raw.flavorText } : {}),
    illustrator: raw.illustrator ?? null,
    deckRules,
    abilities,
    variants,
    source: 'official',
    ...(raw.imageExt ? { imageExt: raw.imageExt } : {}),
  };
}

function isMobilePortraitViewport(): boolean {
  const g = globalThis as unknown as {
    matchMedia?: (query: string) => { matches: boolean };
  };
  return typeof g.matchMedia === 'function'
    ? g.matchMedia('(max-width: 768px)').matches
    : false;
}

function buildDisplayCardImageUrl(managementNo: string, ext: string): string {
  if (isMobilePortraitViewport()) {
    return `/cards_mobile/${managementNo}.webp`;
  }
  return `/cards/${managementNo}.${ext}`;
}

export function recordToCardDef(rec: CardRecord): CardDefinition {
  const variants: CardVariant[] =
    rec.variants && rec.variants.length > 0
      ? rec.variants
      : [
          {
            managementNo: rec.cardNumber,
            rarity: rec.rarity,
            illustrator: rec.illustrator ?? null,
            product: rec.product ?? '',
            isDefault: true,
          },
        ];
  const defaultVariant = variants.find((v) => v.isDefault) ?? variants[0]!;
  const type = mapType(rec.type);
  const ext = rec.imageExt || 'png';
  const abilities =
    rec.abilities ?? parseCardAbilitiesFromText(rec.text ?? '', rec.type);
  const deckRules = rec.deckRules ?? parseDeckRules(rec.text ?? '', rec.rarity);
  const hasBlockerFromAbilities = abilities.some((a) =>
    a.keywords.includes('blocker'),
  );
  const hasSpCallFromAbilities = abilities.some((a) =>
    a.keywords.includes('sp_call'),
  );

  return {
    id: rec.cardNumber,
    artId: defaultVariant.managementNo,
    setCode: rec.setCode || deriveSetCode(rec.cardNumber),
    product: rec.product || defaultVariant.product || '',
    name: rec.name,
    rarity: rec.rarity,
    type,
    cardClass: (rec.cardClasses?.[0] ?? rec.cardClass ?? 'sol') as CardClass,
    ...(rec.cardClasses && rec.cardClasses.length > 0
      ? { cardClasses: rec.cardClasses as CardClass[] }
      : {}),
    level: rec.level ?? 0,
    power: rec.power ?? undefined,
    colors: mapColors(rec.colors ?? []),
    triggerColors: mapColors(rec.triggerColors ?? []),
    tags: rec.tags ?? [],
    text: rec.text ?? '',
    flavorText: rec.flavorText,
    imageUrl: buildDisplayCardImageUrl(defaultVariant.managementNo, ext),
    fullImageUrl: `/cards/${defaultVariant.managementNo}.${ext}`,
    illustrator: rec.illustrator ?? null,
    variants,
    deckRules,
    abilities,
    source: rec.source ?? 'official',
    updatedAt: rec.updatedAt,
    hasBlocker:
      type === 'liver' &&
      (hasBlockerFromAbilities ||
        (rec.text ?? '').includes('攻撃かカラーコールを中止し、このカードとバトルする')),
    hasSpCall:
      type === 'liver' &&
      (hasSpCallFromAbilities ||
        (rec.text ?? '').includes('このカードでSPコールする')),
    isLimitedSameTag:
      deckRules.limitedSameTag || (rec.text ?? '').includes('限定:同じ#'),
  };
}

export const CARD_DATABASE: Record<string, CardDefinition> = {};
export const CARD_VARIANTS: Record<string, CardVariant[]> = {
  ...(rawVariants as Record<string, CardVariant[]>),
};

const cardRecordStore: Record<string, CardRecord> = {};

function buildStarterList(prefix: string): { cardId: string; count: number }[] {
  const twoCountSuffixes = new Set(['009', '013', '014', '015', '016']);
  const list: { cardId: string; count: number }[] = [];
  for (let i = 2; i <= 16; i++) {
    const suf = String(i).padStart(3, '0');
    list.push({
      cardId: `${prefix}-${suf}`,
      count: twoCountSuffixes.has(suf) ? 2 : 4,
    });
  }
  return list;
}

const STARTER_DECK_META = [
  {
    id: 'SD01',
    name: '月ノ美兎 デッキ',
    subtitle: '#JK 展開＆バトル制圧',
    cardClass: 'sol' as CardClass,
    channelId: 'NJ-SD01-001',
    prefix: 'NJ-SD01',
  },
  {
    id: 'SD02',
    name: '葛葉 デッキ',
    subtitle: 'ログ肥やし＆高火力除去',
    cardClass: 'luna' as CardClass,
    channelId: 'NJ-SD02-001',
    prefix: 'NJ-SD02',
  },
  {
    id: 'SD03',
    name: '笹木咲 デッキ',
    subtitle: '手札補充＆大型フィニッシュ',
    cardClass: 'comet' as CardClass,
    channelId: 'NJ-SD03-001',
    prefix: 'NJ-SD03',
  },
  {
    id: 'SD04',
    name: '加賀美ハヤト デッキ',
    subtitle: '全表カラーコール速攻',
    cardClass: 'stella' as CardClass,
    channelId: 'NJ-SD04-001',
    prefix: 'NJ-SD04',
  },
];

export const STARTER_DECKS: StarterDeckInfo[] = [];

function rebuildStarterDecks(): void {
  STARTER_DECKS.length = 0;
  for (const meta of STARTER_DECK_META) {
    const ch = CARD_DATABASE[meta.channelId];
    if (!ch) continue;
    STARTER_DECKS.push({
      id: meta.id,
      name: meta.name,
      subtitle: meta.subtitle,
      cardClass: meta.cardClass,
      channel: ch,
      cards: buildStarterList(meta.prefix),
    });
  }
}

/**
 * カードデータベースをランタイムに丸ごと差し替える（再ビルド不要）
 */
export function replaceCardDatabase(records: CardRecord[]): void {
  for (const key of Object.keys(CARD_DATABASE)) {
    delete CARD_DATABASE[key];
  }
  for (const key of Object.keys(cardRecordStore)) {
    delete cardRecordStore[key];
  }
  for (const rec of records) {
    if (rec.deleted) continue;
    cardRecordStore[rec.cardNumber] = rec;
    const def = recordToCardDef(rec);
    CARD_DATABASE[def.id] = def;
    if (def.variants && def.variants.length > 0) {
      CARD_VARIANTS[def.id] = def.variants;
    }
  }
  rebuildStarterDecks();
}

// 初期ロード（バンドル済みフォールバックデータ）
const initialRecords: CardRecord[] = (rawCards as RawCardJson[]).map((raw) =>
  legacyRawToCardRecord(raw, CARD_VARIANTS),
);
replaceCardDatabase(initialRecords);

export function getAllCardRecords(): CardRecord[] {
  return Object.values(cardRecordStore).sort((a, b) =>
    a.cardNumber.localeCompare(b.cardNumber),
  );
}

export function getAvailableSetCodes(): string[] {
  const set = new Set<string>();
  for (const def of Object.values(CARD_DATABASE)) {
    set.add(def.setCode || deriveSetCode(def.id));
  }
  return Array.from(set).sort((a, b) => a.localeCompare(b));
}

export function getStarterDeck(deckId: string): StarterDeckInfo {
  return STARTER_DECKS.find((d) => d.id === deckId) ?? STARTER_DECKS[0]!;
}

export function getCardVariants(cardId: string): CardVariant[] {
  return CARD_DATABASE[cardId]?.variants ?? CARD_VARIANTS[cardId] ?? [];
}

export function getCardDef(cardId: string, artId?: string): CardDefinition {
  const def = CARD_DATABASE[cardId];
  if (!def) {
    throw new Error(`Unknown cardId: ${cardId}`);
  }
  if (!artId || artId === def.artId || artId === def.id) {
    return def;
  }
  const variant = def.variants?.find((v) => v.managementNo === artId);
  if (!variant) {
    return def;
  }
  const extMatch = (def.fullImageUrl ?? def.imageUrl).match(/\.([a-z0-9]+)(?:\?.*)?$/i);
  const ext = extMatch?.[1] === 'webp' ? 'png' : (extMatch?.[1] ?? 'png');
  return {
    ...def,
    artId: variant.managementNo,
    rarity: variant.rarity || def.rarity,
    illustrator: variant.illustrator ?? def.illustrator,
    imageUrl: buildDisplayCardImageUrl(variant.managementNo, ext),
    fullImageUrl: `/cards/${variant.managementNo}.${ext}`,
  };
}

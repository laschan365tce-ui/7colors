import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  deriveSetCode,
  parseCardAbilitiesFromText,
  parseDeckRules,
  type CardRecord,
} from '../engine/cardAbilities.ts';
import type { CardClass, CardVariant } from '../engine/types.ts';
import {
  getWritableImageDir,
  loadOfficialRecords,
  saveOfficialRecordsBySet,
} from './cardStorage.ts';

const ORIGIN = 'https://www.takaratomy.co.jp';
const API_BASE = `${ORIGIN}/products/nijisanji-7colors/api1.0/card-search`;
const IMG_BASE = `${ORIGIN}/products/nijisanji-7colors/card-search/images/card`;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const CONCURRENCY = 4;
const DELAY_MS = 40;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const CARD_TYPE_MAP: Record<string, 'CHANNEL' | 'LIVER' | 'EVENT' | 'STAGE'> = {
  チャンネル: 'CHANNEL',
  ライバー: 'LIVER',
  イベント: 'EVENT',
  ステージ: 'STAGE',
};

const CLASS_MAP: Record<string, CardClass> = {
  太陽: 'sol',
  月: 'luna',
  彗星: 'comet',
  星: 'stella',
};

const COLOR_MAP: Record<string, string> = {
  レッド: 'R',
  オレンジ: 'O',
  イエロー: 'Y',
  グリーン: 'G',
  ブルー: 'B',
  アイボリー: 'I',
  ベルベット: 'V',
};

interface OfficialApiCard {
  card_no?: string;
  management_no?: string;
  card_name?: string;
  rarity?: string;
  card_type?: string;
  level?: number | null;
  power?: number | null;
  card_text?: string;
  limited?: string;
  upper_limit?: number | null;
  flavor_text?: string;
  modified?: string;
  set_names?: { name?: string }[];
  illustrators?: { name?: string }[];
  colors?: { name?: string }[];
  tags?: { name?: string }[];
  classifications?: { name?: string }[];
}

function parseTriggerColors(text: string): string[] {
  const m = text.match(/【?トリガー[：:]\s*([ROYGBIV\s・,、]+)】?/);
  if (!m?.[1]) return [];
  return Array.from(new Set(m[1].match(/[ROYGBIV]/g) ?? []));
}

function buildCardText(apiCard: OfficialApiCard): string {
  const rawText = String(apiCard.card_text ?? '').trim();
  const limited = String(apiCard.limited ?? '').trim();
  if (limited.includes('同じ#') && !rawText.includes('限定:同じ#')) {
    return rawText ? `【限定:同じ#】\n${rawText}` : '【限定:同じ#】';
  }
  return rawText;
}

function apiCardToRecord(
  apiCard: OfficialApiCard,
  variants: CardVariant[],
): CardRecord {
  const cardNo = String(apiCard.card_no ?? '').trim();
  const type = CARD_TYPE_MAP[String(apiCard.card_type ?? '')] ?? 'LIVER';
  const classes = (apiCard.classifications ?? [])
    .map((c) => CLASS_MAP[String(c?.name ?? '')])
    .filter((c): c is CardClass => Boolean(c));
  const cardClass: CardClass = classes[0] ?? 'sol';
  const colors = (apiCard.colors ?? [])
    .map((c) => COLOR_MAP[String(c?.name ?? '')])
    .filter((c): c is string => Boolean(c));
  const tags = (apiCard.tags ?? [])
    .map((t) => String(t?.name ?? '').trim())
    .filter(Boolean);
  const text = buildCardText(apiCard);
  const rarity = String(apiCard.rarity ?? '').trim() || 'N';
  const triggerColors = type === 'CHANNEL' ? parseTriggerColors(text) : [];
  const illustrator =
    (apiCard.illustrators ?? [])
      .map((i) => String(i?.name ?? '').trim())
      .filter(Boolean)
      .join(' / ') || null;
  const product = (apiCard.set_names ?? [])
    .map((s) => String(s?.name ?? '').trim())
    .filter(Boolean)
    .join(' / ');
  const flavorText = String(apiCard.flavor_text ?? '').trim();

  return {
    cardNumber: cardNo,
    setCode: deriveSetCode(cardNo),
    product,
    rarity,
    type,
    name: String(apiCard.card_name ?? '').trim(),
    cardClass,
    ...(classes.length > 1 ? { cardClasses: classes } : {}),
    level: apiCard.level ?? null,
    power: apiCard.power ?? null,
    colors,
    triggerColors,
    tags,
    text,
    ...(flavorText ? { flavorText } : {}),
    illustrator,
    deckRules: parseDeckRules(text, rarity, apiCard.upper_limit),
    abilities: parseCardAbilitiesFromText(text, type),
    variants,
    source: 'official',
    updatedAt: apiCard.modified || new Date().toISOString(),
  };
}

async function fetchOfficialCardList(): Promise<{
  cards: OfficialApiCard[];
  cookieHeader: string;
}> {
  const formRes = await fetch(`${API_BASE}/form.json`, {
    headers: {
      Cookie: 'agecheck=true',
      'X-Requested-With': 'XMLHttpRequest',
      'User-Agent': USER_AGENT,
    },
  });
  if (!formRes.ok) {
    throw new Error(`公式API form.json の取得に失敗しました (HTTP ${formRes.status})`);
  }
  const setCookies = formRes.headers.getSetCookie?.() ?? [];
  const sessionCookies = setCookies
    .map((c) => c.split(';')[0])
    .filter(Boolean);
  const cookieHeader = ['agecheck=true', ...sessionCookies].join('; ');

  const formData = (await formRes.json()) as { csrf?: string };
  const csrfToken = formData?.csrf;
  if (!csrfToken) {
    throw new Error('公式APIから CSRF トークンを取得できませんでした');
  }

  async function fetchPage(page: number) {
    const res = await fetch(`${API_BASE}/result`, {
      method: 'POST',
      headers: {
        Cookie: cookieHeader,
        'Content-Type': 'application/json',
        'X-CSRF-Token': csrfToken!,
        'X-Requested-With': 'XMLHttpRequest',
        'User-Agent': USER_AGENT,
      },
      body: JSON.stringify({ page, search_type: 'card-search' }),
    });
    if (!res.ok) {
      throw new Error(`公式API page ${page} の取得に失敗しました (HTTP ${res.status})`);
    }
    return (await res.json()) as {
      cards?: OfficialApiCard[];
      totalPages?: number;
    };
  }

  const first = await fetchPage(1);
  if (!Array.isArray(first?.cards)) {
    throw new Error('公式APIのレスポンス形式が想定外です');
  }

  const allCards: OfficialApiCard[] = [...first.cards];
  const totalPages = Number(first.totalPages ?? 1);
  for (let page = 2; page <= totalPages; page++) {
    await sleep(DELAY_MS);
    const data = await fetchPage(page);
    if (Array.isArray(data?.cards)) {
      allCards.push(...data.cards);
    }
  }

  return { cards: allCards, cookieHeader };
}

async function downloadImage(
  managementNo: string,
  outDir: string,
  cookieHeader: string,
  retries = 3,
): Promise<{ managementNo: string; ok: boolean; error?: string }> {
  const url = `${IMG_BASE}/${encodeURIComponent(managementNo)}.png`;
  const dest = join(outDir, `${managementNo}.png`);

  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const res = await fetch(url, {
        headers: {
          Cookie: cookieHeader,
          'User-Agent': USER_AGENT,
        },
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = Buffer.from(await res.arrayBuffer());
      writeFileSync(dest, buf);
      return { managementNo, ok: true };
    } catch (err) {
      if (attempt === retries) {
        return { managementNo, ok: false, error: String(err) };
      }
      await sleep(300 * attempt);
    }
  }
  return { managementNo, ok: false, error: 'Unknown error' };
}

export interface OfficialSyncOptions {
  updateExisting?: boolean;
  downloadImages?: boolean;
}

export interface OfficialSyncSummary {
  totalApiEntries: number;
  addedCards: { cardNumber: string; name: string; type: string; setCode: string }[];
  updatedCards: { cardNumber: string; name: string; setCode: string }[];
  downloadedImages: number;
  failedImages: string[];
  sets: string[];
}

export async function syncOfficialCards(
  options: OfficialSyncOptions = {},
): Promise<OfficialSyncSummary> {
  const updateExisting = options.updateExisting ?? false;
  const shouldDownloadImages = options.downloadImages ?? true;

  const { cards, cookieHeader } = await fetchOfficialCardList();

  const variantsByCardNo = new Map<string, CardVariant[]>();
  const defaultEntryByCardNo = new Map<string, OfficialApiCard>();

  for (const c of cards) {
    const cardNo = String(c.card_no ?? '').trim();
    const managementNo = String(c.management_no ?? '').trim();
    if (!cardNo || !managementNo) continue;

    if (!defaultEntryByCardNo.has(cardNo) || managementNo === cardNo) {
      defaultEntryByCardNo.set(cardNo, c);
    }

    const list = variantsByCardNo.get(cardNo) ?? [];
    if (!list.some((v) => v.managementNo === managementNo)) {
      const illustrator =
        (c.illustrators ?? [])
          .map((i) => String(i?.name ?? '').trim())
          .filter(Boolean)
          .join(' / ') || null;
      const product = (c.set_names ?? [])
        .map((s) => String(s?.name ?? '').trim())
        .filter(Boolean)
        .join(' / ');
      list.push({
        managementNo,
        rarity: String(c.rarity ?? '').trim(),
        illustrator,
        product,
        isDefault: managementNo === cardNo,
      });
      variantsByCardNo.set(cardNo, list);
    }
  }

  for (const list of variantsByCardNo.values()) {
    list.sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      return a.managementNo.localeCompare(b.managementNo);
    });
  }

  const existingOfficial = loadOfficialRecords();
  const mergedMap = new Map<string, CardRecord>();
  for (const rec of existingOfficial) {
    mergedMap.set(rec.cardNumber, rec);
  }

  const addedCards: OfficialSyncSummary['addedCards'] = [];
  const updatedCards: OfficialSyncSummary['updatedCards'] = [];

  for (const [cardNo, apiCard] of defaultEntryByCardNo.entries()) {
    if (apiCard.card_type === 'カラー') continue;
    const variants = variantsByCardNo.get(cardNo) ?? [];
    const incoming = apiCardToRecord(apiCard, variants);
    const existing = mergedMap.get(cardNo);

    if (!existing) {
      mergedMap.set(cardNo, incoming);
      addedCards.push({
        cardNumber: incoming.cardNumber,
        name: incoming.name,
        type: incoming.type,
        setCode: incoming.setCode,
      });
    } else if (updateExisting) {
      const changed =
        existing.text !== incoming.text ||
        existing.name !== incoming.name ||
        existing.power !== incoming.power ||
        existing.level !== incoming.level ||
        existing.product !== incoming.product ||
        (existing.variants?.length ?? 0) !== (incoming.variants?.length ?? 0);
      mergedMap.set(cardNo, incoming);
      if (changed) {
        updatedCards.push({
          cardNumber: incoming.cardNumber,
          name: incoming.name,
          setCode: incoming.setCode,
        });
      }
    } else if ((existing.variants?.length ?? 0) !== variants.length) {
      // 新規パラレル画像が増えた場合だけ variants を補完
      mergedMap.set(cardNo, { ...existing, variants });
    }
  }

  const sets = saveOfficialRecordsBySet(Array.from(mergedMap.values()));

  let downloadedImages = 0;
  const failedImages: string[] = [];

  if (shouldDownloadImages) {
    const outDir = getWritableImageDir();
    mkdirSync(outDir, { recursive: true });
    const uniqueMgmtNos = Array.from(
      new Set(
        cards
          .map((c) => String(c.management_no ?? '').trim())
          .filter(Boolean),
      ),
    );
    const missing = uniqueMgmtNos.filter(
      (mgmtNo) =>
        !existsSync(join(outDir, `${mgmtNo}.png`)) &&
        !existsSync(join(process.cwd(), 'public', 'cards', `${mgmtNo}.png`)),
    );

    let cursor = 0;
    async function worker() {
      while (cursor < missing.length) {
        const idx = cursor++;
        const mgmtNo = missing[idx]!;
        const res = await downloadImage(mgmtNo, outDir, cookieHeader);
        if (res.ok) downloadedImages++;
        else failedImages.push(mgmtNo);
        await sleep(DELAY_MS);
      }
    }

    if (missing.length > 0) {
      await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));
    }
  }

  addedCards.sort((a, b) => a.cardNumber.localeCompare(b.cardNumber));
  updatedCards.sort((a, b) => a.cardNumber.localeCompare(b.cardNumber));

  return {
    totalApiEntries: cards.length,
    addedCards,
    updatedCards,
    downloadedImages,
    failedImages,
    sets,
  };
}

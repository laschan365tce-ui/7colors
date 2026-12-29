import { CARD_DATABASE, getCardDef, getStarterDeck } from './starterCards.ts';
import {
  getCardMaxCopies,
  isCardCompatibleWithChannel,
  isIrisOneCard,
  SEVEN_COLORS,
  type CardClass,
  type CardDefinition,
  type SevenColor,
} from './types.ts';

export interface CustomDeckCardEntry {
  cardId: string;
  count: number;
  artId?: string;
}

export interface CustomDeckData {
  id: string;
  name: string;
  channelId: string;
  channelArtId?: string;
  cards: CustomDeckCardEntry[];
}

export interface DeckValidationResult {
  valid: boolean;
  totalCards: number;
  errors: string[];
}

export function getAllChannels(): CardDefinition[] {
  return Object.values(CARD_DATABASE)
    .filter((c) => c.type === 'channel')
    .sort((a, b) => a.id.localeCompare(b.id));
}

export function getAllMainCards(): CardDefinition[] {
  return Object.values(CARD_DATABASE)
    .filter((c) => c.type !== 'channel')
    .sort((a, b) => a.level - b.level || a.id.localeCompare(b.id));
}

export function getCardsByClass(cardClass: CardClass): CardDefinition[] {
  return getAllMainCards().filter((c) => c.cardClass === cardClass);
}

export function validateDeck(deck: CustomDeckData): DeckValidationResult {
  const errors: string[] = [];
  const channel = CARD_DATABASE[deck.channelId];
  if (!channel || channel.type !== 'channel') {
    errors.push('有効なチャンネルカードを選択してください。');
  }

  let totalCards = 0;
  let irisOneTotal = 0;
  const counts = new Map<string, number>();

  for (const entry of deck.cards) {
    if (entry.count <= 0) continue;
    const def = CARD_DATABASE[entry.cardId];
    if (!def) {
      errors.push(`不明なカードID: ${entry.cardId}`);
      continue;
    }
    if (def.type === 'channel') {
      errors.push(`チャンネルカード (${def.name}) はメインデッキに入れられません。`);
      continue;
    }
    if (channel && !isCardCompatibleWithChannel(def, channel)) {
      errors.push(`クラス違いのカード (${def.name}) は入れられません。`);
    }
    const next = (counts.get(entry.cardId) ?? 0) + entry.count;
    counts.set(entry.cardId, next);
    totalCards += entry.count;
    if (isIrisOneCard(def)) {
      irisOneTotal += entry.count;
    }
  }

  for (const [cardId, count] of counts.entries()) {
    const def = getCardDef(cardId);
    const maxCopies = getCardMaxCopies(def);
    if (count > maxCopies) {
      errors.push(
        maxCopies === 1
          ? `IRIS ONE (${def.name}) はデッキに1枚までです (現在 ${count} 枚)。`
          : `同名カード (${def.name}) は最大${maxCopies}枚までです (現在 ${count} 枚)。`,
      );
    }
  }

  if (irisOneTotal > 1) {
    errors.push(
      `IRIS ONE (IO) カードは別カードを含めデッキ全体で合計1枚までです (現在 ${irisOneTotal} 枚)。`,
    );
  }

  if (totalCards !== 50) {
    errors.push(`メインデッキはちょうど50枚にしてください (現在 ${totalCards} 枚)。`);
  }

  return {
    valid: errors.length === 0,
    totalCards,
    errors,
  };
}

export function starterToCustomDeck(starterId: string): CustomDeckData {
  const s = getStarterDeck(starterId);
  return {
    id: `custom-${Date.now()}`,
    name: `${s.name} (改)`,
    channelId: s.channel.id,
    cards: s.cards.map((c) => ({ ...c })),
  };
}

export function getDeckColorStats(
  deck: CustomDeckData,
): Record<SevenColor, number> {
  const stats: Record<SevenColor, number> = {
    red: 0,
    orange: 0,
    yellow: 0,
    green: 0,
    blue: 0,
    indigo: 0,
    purple: 0,
  };
  for (const entry of deck.cards) {
    const def = CARD_DATABASE[entry.cardId];
    if (!def) continue;
    for (const c of def.colors) {
      if (SEVEN_COLORS.includes(c)) {
        stats[c] += entry.count;
      }
    }
  }
  return stats;
}

export function getDeckLevelCurve(deck: CustomDeckData): Record<number, number> {
  const curve: Record<number, number> = {
    0: 0,
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
  };
  for (const entry of deck.cards) {
    const def = CARD_DATABASE[entry.cardId];
    if (!def) continue;
    const bucket = Math.min(5, def.level);
    curve[bucket] = (curve[bucket] ?? 0) + entry.count;
  }
  return curve;
}

export function getDeckLevelCounts(deck: CustomDeckData): Record<number, number> {
  const counts: Record<number, number> = {
    0: 0,
    1: 0,
    2: 0,
    3: 0,
    4: 0,
    5: 0,
    6: 0,
    7: 0,
    8: 0,
    9: 0,
    10: 0,
  };
  for (const entry of deck.cards) {
    const def = CARD_DATABASE[entry.cardId];
    if (!def) continue;
    const lv = Math.max(0, Math.min(10, def.level));
    counts[lv] = (counts[lv] ?? 0) + entry.count;
  }
  return counts;
}

export function getDeckTypeStats(deck: CustomDeckData): {
  liver: number;
  event: number;
  stage: number;
} {
  const stats = { liver: 0, event: 0, stage: 0 };
  for (const entry of deck.cards) {
    const def = CARD_DATABASE[entry.cardId];
    if (!def || entry.count <= 0) continue;
    if (def.type === 'liver') stats.liver += entry.count;
    else if (def.type === 'event') stats.event += entry.count;
    else if (def.type === 'stage') stats.stage += entry.count;
  }
  return stats;
}

const TYPE_SORT_ORDER: Record<string, number> = {
  liver: 0,
  event: 1,
  stage: 2,
};

export function sortDeckEntriesOfficial(
  entries: CustomDeckCardEntry[],
): CustomDeckCardEntry[] {
  return [...entries]
    .filter((e) => e.count > 0)
    .sort((a, b) => {
      const da = getCardDef(a.cardId);
      const db = getCardDef(b.cardId);
      const ta = TYPE_SORT_ORDER[da.type] ?? 9;
      const tb = TYPE_SORT_ORDER[db.type] ?? 9;
      if (ta !== tb) return ta - tb;
      if (db.level !== da.level) return db.level - da.level;
      return da.id.localeCompare(db.id);
    });
}

export function exportDeckToText(deck: CustomDeckData): string {
  const lines: string[] = [];
  lines.push(`# ${deck.name}`);
  const chArt =
    deck.channelArtId && deck.channelArtId !== deck.channelId
      ? ` [${deck.channelArtId}]`
      : '';
  lines.push(`CH ${deck.channelId}${chArt}`);
  const sorted = [...deck.cards]
    .filter((c) => c.count > 0)
    .sort((a, b) => a.cardId.localeCompare(b.cardId));
  for (const entry of sorted) {
    const def = CARD_DATABASE[entry.cardId];
    const artTag =
      entry.artId && entry.artId !== entry.cardId ? ` [${entry.artId}]` : '';
    lines.push(
      `${entry.count}x ${entry.cardId}${artTag} ${def ? `// ${def.name}` : ''}`.trim(),
    );
  }
  return lines.join('\n');
}

export function parseDeckFromText(
  rawText: string,
  fallbackId?: string,
): { ok: true; deck: CustomDeckData } | { ok: false; error: string } {
  const lines = rawText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  let name = 'インポートデッキ';
  let channelId = '';
  let channelArtId: string | undefined;
  const counts = new Map<string, number>();
  const artIds = new Map<string, string>();

  for (const line of lines) {
    if (line.startsWith('#')) {
      const stripped = line.replace(/^#+\s*/, '').trim();
      if (stripped) name = stripped;
      continue;
    }
    const chMatch = line.match(/^CH\s+(NJ-[A-Z0-9-]+)(?:\s+\[([A-Z0-9_-]+)\])?/i);
    if (chMatch?.[1]) {
      channelId = chMatch[1].toUpperCase();
      if (chMatch[2]) channelArtId = chMatch[2].toUpperCase();
      continue;
    }
    const cardMatch = line.match(
      /^(\d+)\s*[x×]?\s+(NJ-[A-Z0-9-]+)(?:\s+\[([A-Z0-9_-]+)\])?/i,
    );
    if (cardMatch?.[1] && cardMatch[2]) {
      const cnt = Number(cardMatch[1]);
      const cid = cardMatch[2].toUpperCase();
      if (CARD_DATABASE[cid] && cnt > 0) {
        counts.set(cid, (counts.get(cid) ?? 0) + cnt);
        if (cardMatch[3]) artIds.set(cid, cardMatch[3].toUpperCase());
      }
      continue;
    }
    // 形式 "NJ-SD01-002 4" にも対応
    const revMatch = line.match(
      /^(NJ-[A-Z0-9-]+)(?:\s+\[([A-Z0-9_-]+)\])?\s+(\d+)/i,
    );
    if (revMatch?.[1] && revMatch[3]) {
      const cid = revMatch[1].toUpperCase();
      const cnt = Number(revMatch[3]);
      if (CARD_DATABASE[cid] && cnt > 0) {
        counts.set(cid, (counts.get(cid) ?? 0) + cnt);
        if (revMatch[2]) artIds.set(cid, revMatch[2].toUpperCase());
      }
    }
  }

  if (!channelId || !CARD_DATABASE[channelId]) {
    return {
      ok: false,
      error: 'チャンネルカード行 (例: CH NJ-SD01-001) が見つかりません。',
    };
  }

  const cards: CustomDeckCardEntry[] = Array.from(counts.entries()).map(
    ([cardId, count]) => {
      const artId = artIds.get(cardId);
      const maxCopies = CARD_DATABASE[cardId]
        ? getCardMaxCopies(CARD_DATABASE[cardId]!)
        : 4;
      return {
        cardId,
        count: Math.min(maxCopies, count),
        ...(artId && artId !== cardId ? { artId } : {}),
      };
    },
  );

  return {
    ok: true,
    deck: {
      id: fallbackId ?? `custom-${Date.now()}`,
      name,
      channelId,
      ...(channelArtId && channelArtId !== channelId ? { channelArtId } : {}),
      cards,
    },
  };
}

import { useMemo, useState } from 'react';
import {
  ClassMarks,
  IconArrowLeft,
  IconChevronLeft,
  IconChevronRight,
  IconClassComet,
  IconClassLuna,
  IconClassSol,
  IconClassStella,
  IconClose,
  IconCode,
  IconDeck,
  IconMinus,
  IconPlus,
  IconSave,
  IconSliders,
  IconSortAsc,
  IconSortDesc,
  IconSparkles,
} from './Icons.tsx';
import {
  exportDeckToText,
  getAllChannels,
  getAllMainCards,
  getDeckColorStats,
  getDeckLevelCounts,
  getDeckTypeStats,
  parseDeckFromText,
  sortDeckEntriesOfficial,
  starterToCustomDeck,
  validateDeck,
  type CustomDeckData,
} from '../engine/deckBuilder.ts';
import {
  getAvailableSetCodes,
  getCardDef,
  getCardVariants,
  STARTER_DECKS,
} from '../engine/starterCards.ts';
import {
  COLOR_HEX,
  COLOR_LABELS,
  COLOR_SHORT,
  getCardClasses,
  getCardMaxCopies,
  isCardCompatibleWithChannel,
  isIrisOneCard,
  SEVEN_COLORS,
  type CardClass,
  type CardDefinition,
  type CardType,
  type SevenColor,
} from '../engine/types.ts';

export interface DeckSelectionMode {
  title: string;
  selectedDeckId: string;
  onPickDeck: (deckId: string) => void;
}

interface DeckBuilderModalProps {
  customDecks: CustomDeckData[];
  initialDeck?: CustomDeckData;
  selectionMode?: DeckSelectionMode;
  onSave: (deck: CustomDeckData) => void;
  onDelete: (deckId: string) => void;
  onClose: () => void;
}

type BuilderView = 'list' | 'step1' | 'step2' | 'step3';
type SortKey = 'level' | 'power' | 'id';

const CLASS_OPTIONS: { key: 'all' | CardClass; name: string; sub: string; color?: string }[] = [
  { key: 'all', name: 'すべて', sub: '' },
  { key: 'sol', name: 'ソル', sub: '太陽', color: '#e11d48' },
  { key: 'luna', name: 'ルナ', sub: '月', color: '#2563eb' },
  { key: 'comet', name: 'コメット', sub: '彗星', color: '#0d9488' },
  { key: 'stella', name: 'ステラ', sub: '星', color: '#d97706' },
];

function renderClassIcon(key: 'all' | CardClass) {
  if (key === 'sol') return <IconClassSol size={18} />;
  if (key === 'luna') return <IconClassLuna size={18} />;
  if (key === 'comet') return <IconClassComet size={18} />;
  if (key === 'stella') return <IconClassStella size={18} />;
  return null;
}

const LEVELS_0_10 = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] as const;

export function DeckBuilderModal({
  customDecks,
  initialDeck,
  selectionMode,
  onSave,
  onDelete,
  onClose,
}: DeckBuilderModalProps) {
  const [view, setView] = useState<BuilderView>(() =>
    initialDeck ? 'step2' : 'list',
  );
  const [deck, setDeck] = useState<CustomDeckData>(
    () => initialDeck ?? starterToCustomDeck('SD01'),
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  // STEP1 フィルター
  const [chSearch, setChSearch] = useState('');
  const [chClassFilter, setChClassFilter] = useState<'all' | CardClass>('all');

  // STEP2 フィルター
  const [search, setSearch] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | CardType>('all');
  const [setFilter, setSetFilter] = useState<string>('all');
  const availableSetCodes = useMemo(() => getAvailableSetCodes(), []);
  const [colorFilter, setColorFilter] = useState<SevenColor[]>([]);
  const [colorLogic, setColorLogic] = useState<'AND' | 'OR'>('AND');
  const [minLevel, setMinLevel] = useState(0);
  const [maxLevel, setMaxLevel] = useState(10);
  const [minPower, setMinPower] = useState(0);
  const [maxPower, setMaxPower] = useState(20000);
  const [onlySameClass, setOnlySameClass] = useState(true);
  const [sortKey, setSortKey] = useState<SortKey>('level');
  const [sortAsc, setSortAsc] = useState(true);

  // サブモーダル
  const [filterModalOpen, setFilterModalOpen] = useState(false);
  const [detailModalOpen, setDetailModalOpen] = useState(false);
  const [textModalOpen, setTextModalOpen] = useState(false);
  const [textModalMode, setTextModalMode] = useState<'edit' | 'import_new'>('edit');
  const [deckCode, setDeckCode] = useState('');
  const [codeMessage, setCodeMessage] = useState<string | null>(null);

  // 絵柄選択 & ホバープレビュー
  const [artSelection, setArtSelection] = useState<Record<string, string>>(() => {
    const src = initialDeck ?? starterToCustomDeck('SD01');
    const map: Record<string, string> = {};
    for (const c of src.cards) {
      if (c.artId) map[c.cardId] = c.artId;
    }
    return map;
  });
  const [channelArtPreview, setChannelArtPreview] = useState<Record<string, string>>(() => {
    const src = initialDeck ?? starterToCustomDeck('SD01');
    return src.channelArtId ? { [src.channelId]: src.channelArtId } : {};
  });
  const [hoveredCard, setHoveredCard] = useState<CardDefinition>(() => {
    const src = initialDeck ?? starterToCustomDeck('SD01');
    return getCardDef(src.channelId, src.channelArtId);
  });

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 2600);
  };

  const openDeckInView = (target: CustomDeckData, nextView: BuilderView) => {
    setDeck({
      ...target,
      cards: target.cards.map((c) => ({ ...c })),
    });
    const nextArt: Record<string, string> = {};
    for (const c of target.cards) {
      if (c.artId) nextArt[c.cardId] = c.artId;
    }
    setArtSelection(nextArt);
    setChannelArtPreview(
      target.channelArtId ? { [target.channelId]: target.channelArtId } : {},
    );
    setHoveredCard(getCardDef(target.channelId, target.channelArtId));
    setConfirmDeleteId(null);
    setFilterModalOpen(false);
    setDetailModalOpen(false);
    setView(nextView);
  };

  const handleCreateNew = (starterId?: string) => {
    if (starterId) {
      const fresh = starterToCustomDeck(starterId);
      openDeckInView(fresh, 'step2');
    } else {
      const fresh = starterToCustomDeck('SD01');
      fresh.name = '新規カスタムデッキ';
      fresh.cards = [];
      openDeckInView(fresh, 'step1');
    }
  };

  const handleDuplicateDeck = (source: CustomDeckData) => {
    const cloned: CustomDeckData = {
      ...source,
      id: `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: `${source.name} (コピー)`,
      cards: source.cards.map((c) => ({ ...c })),
    };
    onSave(cloned);
    setConfirmDeleteId(null);
    showToast(`「${cloned.name}」を複製しました`);
  };

  const handleSaveAndBack = () => {
    onSave(deck);
    setView('list');
    showToast(`「${deck.name}」を保存しました`);
  };

  const channels = useMemo(() => getAllChannels(), []);
  const allMainCards = useMemo(() => getAllMainCards(), []);
  const selectedChannel = getCardDef(deck.channelId, deck.channelArtId);
  const channelVariants = useMemo(
    () => getCardVariants(deck.channelId),
    [deck.channelId],
  );

  const validation = useMemo(() => validateDeck(deck), [deck]);
  const colorStats = useMemo(() => getDeckColorStats(deck), [deck]);
  const levelCounts = useMemo(() => getDeckLevelCounts(deck), [deck]);
  const typeStats = useMemo(() => getDeckTypeStats(deck), [deck]);
  const deckEntriesOfficial = useMemo(
    () => sortDeckEntriesOfficial(deck.cards),
    [deck.cards],
  );

  const countOf = (cardId: string): number =>
    deck.cards.find((c) => c.cardId === cardId)?.count ?? 0;

  const getSelectedArtId = (cardId: string): string | undefined => {
    if (cardId === deck.channelId) return deck.channelArtId;
    return deck.cards.find((c) => c.cardId === cardId)?.artId ?? artSelection[cardId];
  };

  const setCardArt = (cardId: string, managementNo: string) => {
    const isDefault = managementNo === cardId;
    const normalized = isDefault ? undefined : managementNo;
    const baseDef = getCardDef(cardId);

    if (baseDef.type === 'channel') {
      if (cardId === deck.channelId) {
        setDeck((prev) => ({
          ...prev,
          channelArtId: normalized,
        }));
      }
      setHoveredCard(getCardDef(cardId, normalized));
      return;
    }

    setArtSelection((prev) => {
      const next = { ...prev };
      if (normalized) next[cardId] = normalized;
      else delete next[cardId];
      return next;
    });

    setDeck((prev) => ({
      ...prev,
      cards: prev.cards.map((c) =>
        c.cardId === cardId
          ? {
              cardId: c.cardId,
              count: c.count,
              ...(normalized ? { artId: normalized } : {}),
            }
          : c,
      ),
    }));
    setHoveredCard(getCardDef(cardId, normalized));
  };

  const cycleCardArt = (cardId: string) => {
    const variants = getCardVariants(cardId);
    if (variants.length <= 1) return;
    const current = getSelectedArtId(cardId) ?? cardId;
    const idx = variants.findIndex((v) => v.managementNo === current);
    const nextVariant = variants[(idx + 1) % variants.length]!;
    setCardArt(cardId, nextVariant.managementNo);
  };

  const irisOneCountInDeck = useMemo(
    () =>
      deck.cards.reduce((sum, c) => {
        if (c.count <= 0) return sum;
        const def = getCardDef(c.cardId);
        return sum + (isIrisOneCard(def) ? c.count : 0);
      }, 0),
    [deck.cards],
  );

  const canIncrementCard = (cardId: string): boolean => {
    const def = getCardDef(cardId);
    if (!isCardCompatibleWithChannel(def, selectedChannel)) return false;
    const current = countOf(cardId);
    const maxCopies = getCardMaxCopies(def);
    if (current >= maxCopies) return false;
    if (isIrisOneCard(def) && irisOneCountInDeck >= 1) return false;
    return true;
  };

  const updateCount = (cardId: string, delta: number) => {
    const def = getCardDef(cardId);
    if (delta > 0 && !canIncrementCard(cardId)) {
      return;
    }
    const maxCopies = getCardMaxCopies(def);
    setDeck((prev) => {
      const existing = prev.cards.find((c) => c.cardId === cardId);
      const current = existing?.count ?? 0;
      const next = Math.max(0, Math.min(maxCopies, current + delta));
      const chosenArt = existing?.artId ?? artSelection[cardId];
      const others = prev.cards.filter((c) => c.cardId !== cardId);
      if (next > 0) {
        others.push({
          cardId,
          count: next,
          ...(chosenArt && chosenArt !== cardId ? { artId: chosenArt } : {}),
        });
      }
      return { ...prev, cards: others };
    });
  };

  const stepChannelArt = (chId: string, delta: number) => {
    const variants = getCardVariants(chId);
    if (variants.length <= 1) return;
    const current =
      channelArtPreview[chId] ??
      (chId === deck.channelId ? deck.channelArtId : undefined) ??
      chId;
    const idx = variants.findIndex((v) => v.managementNo === current);
    const nextIdx = ((idx === -1 ? 0 : idx) + delta + variants.length) % variants.length;
    const nextArt = variants[nextIdx]!.managementNo;
    setChannelArtPreview((prev) => ({ ...prev, [chId]: nextArt }));
    if (chId === deck.channelId) {
      setCardArt(chId, nextArt);
    }
  };

  const handleSelectChannel = (newChannelId: string, goNext = true) => {
    const chosenArt =
      channelArtPreview[newChannelId] ??
      (newChannelId === deck.channelId ? deck.channelArtId : undefined);
    const normalizedArt =
      chosenArt && chosenArt !== newChannelId ? chosenArt : undefined;
    const ch = getCardDef(newChannelId, normalizedArt);
    setHoveredCard(ch);
    setDeck((prev) => ({
      ...prev,
      channelId: newChannelId,
      channelArtId: normalizedArt,
      cards: prev.cards.filter((c) =>
        isCardCompatibleWithChannel(getCardDef(c.cardId), ch),
      ),
    }));
    if (goNext) setView('step2');
  };

  const clearCards = () => {
    setDeck((prev) => ({ ...prev, cards: [] }));
  };

  const resetFilters = () => {
    setSearch('');
    setTypeFilter('all');
    setSetFilter('all');
    setColorFilter([]);
    setColorLogic('AND');
    setMinLevel(0);
    setMaxLevel(10);
    setMinPower(0);
    setMaxPower(20000);
    setOnlySameClass(true);
  };

  const toggleColorFilter = (c: SevenColor) => {
    setColorFilter((prev) =>
      prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c],
    );
  };

  const activeFilterCount = useMemo(() => {
    let n = 0;
    if (typeFilter !== 'all') n++;
    if (setFilter !== 'all') n++;
    if (colorFilter.length > 0) n++;
    if (minLevel > 0 || maxLevel < 10) n++;
    if (minPower > 0 || maxPower < 20000) n++;
    if (!onlySameClass) n++;
    return n;
  }, [typeFilter, setFilter, colorFilter, minLevel, maxLevel, minPower, maxPower, onlySameClass]);

  const filteredChannels = useMemo(() => {
    const q = chSearch.trim().toLowerCase();
    return channels.filter((ch) => {
      if (chClassFilter !== 'all' && !getCardClasses(ch).includes(chClassFilter)) {
        return false;
      }
      if (q) {
        const hay = `${ch.id} ${ch.name} ${ch.text} ${ch.tags.join(' ')}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [channels, chSearch, chClassFilter]);

  const filteredCatalog = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = allMainCards.filter((card) => {
      if (onlySameClass && !isCardCompatibleWithChannel(card, selectedChannel)) {
        return false;
      }
      if (typeFilter !== 'all' && card.type !== typeFilter) return false;
      if (setFilter === 'SD' && !(card.setCode ?? '').startsWith('SD') && !card.id.startsWith('NJ-SD')) {
        return false;
      }
      if (
        setFilter !== 'all' &&
        setFilter !== 'SD' &&
        (card.setCode ?? '') !== setFilter &&
        !card.id.startsWith(`NJ-${setFilter}`)
      ) {
        return false;
      }
      if (card.level < minLevel || card.level > maxLevel) return false;
      if (minPower > 0 || maxPower < 20000) {
        const p = card.power ?? 0;
        if (card.power === undefined || p < minPower || p > maxPower) return false;
      }
      if (colorFilter.length > 0) {
        const matched =
          colorLogic === 'AND'
            ? colorFilter.every((c) => card.colors.includes(c))
            : colorFilter.some((c) => card.colors.includes(c));
        if (!matched) return false;
      }
      if (q) {
        const hay = `${card.id} ${card.name} ${card.text} ${card.tags.join(' ')} ${card.illustrator ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      let cmp = 0;
      if (sortKey === 'level') cmp = a.level - b.level || a.id.localeCompare(b.id);
      else if (sortKey === 'power') cmp = (a.power ?? -1) - (b.power ?? -1) || a.id.localeCompare(b.id);
      else cmp = a.id.localeCompare(b.id);
      return sortAsc ? cmp : -cmp;
    });
    return list;
  }, [
    allMainCards,
    onlySameClass,
    selectedChannel,
    typeFilter,
    setFilter,
    minLevel,
    maxLevel,
    minPower,
    maxPower,
    colorFilter,
    colorLogic,
    search,
    sortKey,
    sortAsc,
  ]);

  const openExportModal = () => {
    setTextModalMode('edit');
    setDeckCode(exportDeckToText(deck));
    setCodeMessage(null);
    setTextModalOpen(true);
  };

  const openImportNewModal = () => {
    setTextModalMode('import_new');
    setDeckCode('');
    setCodeMessage(null);
    setTextModalOpen(true);
  };

  const handleImportCode = () => {
    const targetId =
      textModalMode === 'import_new'
        ? `custom-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
        : deck.id;
    const res = parseDeckFromText(deckCode, targetId);
    if (!res.ok) {
      setCodeMessage(res.error);
      return;
    }
    setDeck(res.deck);
    const nextArt: Record<string, string> = {};
    for (const c of res.deck.cards) {
      if (c.artId) nextArt[c.cardId] = c.artId;
    }
    setArtSelection(nextArt);
    setHoveredCard(getCardDef(res.deck.channelId, res.deck.channelArtId));
    setTextModalOpen(false);
    setView('step2');
  };

  const maxColorStat = Math.max(1, ...SEVEN_COLORS.map((c) => colorStats[c]));
  const maxLevelStat = Math.max(1, ...LEVELS_0_10.map((lv) => levelCounts[lv] ?? 0));

  const renderOfficialSummaryBar = () => (
    <div className="ob-summary-bar">
      {/* CHANNEL */}
      <div className="ob-summary-col ob-summary-ch">
        <div className="ob-summary-heading">CHANNEL</div>
        <img
          src={selectedChannel.imageUrl}
          alt={selectedChannel.name}
          className="ob-summary-ch-img"
          onMouseEnter={() => setHoveredCard(selectedChannel)}
        />
      </div>

      {/* TOTAL CARDS */}
      <div className="ob-summary-col ob-summary-total">
        <div className="ob-summary-heading">TOTAL CARDS</div>
        <div className="ob-total-box">
          <div className="ob-total-left">
            <span className="ob-total-label">
              <IconDeck size={13} /> デッキ総数
            </span>
            <div className="ob-total-num">
              <strong
                style={{
                  color: validation.totalCards === 50 ? '#0b2239' : '#d97706',
                }}
              >
                {validation.totalCards}
              </strong>
              <span>/50</span>
            </div>
          </div>
          <div className="ob-total-breakdown">
            <div>
              <span>LIVER</span>
              <strong>{typeStats.liver}</strong>
            </div>
            <div>
              <span>EVENT</span>
              <strong>{typeStats.event}</strong>
            </div>
            <div>
              <span>STAGE</span>
              <strong>{typeStats.stage}</strong>
            </div>
          </div>
        </div>
      </div>

      {/* COLOR */}
      <div className="ob-summary-col ob-summary-color">
        <div className="ob-summary-heading">COLOR</div>
        <div className="ob-vchart-color">
          {SEVEN_COLORS.map((c) => {
            const val = colorStats[c];
            const pct = val === 0 ? 0 : Math.max(12, Math.round((val / maxColorStat) * 100));
            return (
              <div key={c} className="ob-vchart-col" title={`${COLOR_LABELS[c]}: ${val}枚`}>
                <span className={`ob-vchart-num ${val === 0 ? 'zero' : ''}`}>{val}</span>
                <div className="ob-vchart-track">
                  <div
                    className="ob-vchart-bar"
                    style={{ height: `${pct}%`, backgroundColor: COLOR_HEX[c] }}
                  />
                </div>
                <span
                  className="ob-color-pip"
                  style={{ backgroundColor: COLOR_HEX[c] }}
                >
                  {COLOR_SHORT[c]}
                </span>
              </div>
            );
          })}
        </div>
      </div>

      {/* LEVEL */}
      <div className="ob-summary-col ob-summary-level">
        <div className="ob-summary-heading">LEVEL</div>
        <div className="ob-vchart-level">
          {LEVELS_0_10.map((lv) => {
            const val = levelCounts[lv] ?? 0;
            const pct = val === 0 ? 0 : Math.max(10, Math.round((val / maxLevelStat) * 100));
            return (
              <div key={lv} className="ob-vchart-col">
                <span className="ob-vchart-num">{val}</span>
                <div className="ob-vchart-track">
                  <div
                    className="ob-vchart-bar ob-vchart-bar-navy"
                    style={{ height: `${pct}%` }}
                  />
                </div>
                <span className="ob-lv-sq">{lv}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );

  const renderStepWizard = () => (
    <div className="ob-wizard-wrap">
      <div className="ob-wizard-top">
        <button
          type="button"
          className="ob-back-btn"
          onClick={() => setView('list')}
          title="マイデッキ一覧へ戻る"
          aria-label="マイデッキ一覧へ戻る"
        >
          <IconArrowLeft size={16} /> <span className="ob-btn-label">マイデッキ一覧</span>
        </button>
        <div className="ob-title-group">
          <div className="ob-title-en">DECK BUILDER</div>
          <div className="ob-title-jp">デッキ編成</div>
        </div>
        <button
          type="button"
          className="ob-close-btn"
          onClick={onClose}
          title="閉じる"
          aria-label="閉じる"
        >
          <IconClose size={16} /> <span className="ob-btn-label">閉じる</span>
        </button>
      </div>

      <div className="ob-steps">
        <button
          type="button"
          className={`ob-step ob-step-1 ${view === 'step1' ? 'active' : ''}`}
          onClick={() => setView('step1')}
        >
          <span className="ob-step-full">
            <span className="ob-step-tag">STEP1</span> チャンネルカード選択
          </span>
          <span className="ob-step-short">
            <span className="ob-step-num">1</span> チャンネル
          </span>
        </button>
        <button
          type="button"
          className={`ob-step ob-step-2 ${view === 'step2' ? 'active' : ''}`}
          onClick={() => setView('step2')}
        >
          <span className="ob-step-full">
            <span className="ob-step-tag">STEP2</span> デッキカード選択
          </span>
          <span className="ob-step-short">
            <span className="ob-step-num">2</span> カード
          </span>
        </button>
        <button
          type="button"
          className={`ob-step ob-step-3 ${view === 'step3' ? 'active' : ''}`}
          onClick={() => setView('step3')}
        >
          <span className="ob-step-full">
            <span className="ob-step-tag">STEP3</span> デッキ保存
          </span>
          <span className="ob-step-short">
            <span className="ob-step-num">3</span> 保存
          </span>
        </button>
      </div>
    </div>
  );

  const starterDeckDatas = useMemo<CustomDeckData[]>(
    () =>
      STARTER_DECKS.map((s) => ({
        id: s.id,
        name: s.name,
        channelId: s.channel.id,
        cards: s.cards.map((c) => ({ ...c })),
      })),
    [],
  );

  const renderDeckSummaryCard = (
    cd: CustomDeckData,
    opts?: { isStarter?: boolean },
  ) => {
    const isStarter = Boolean(opts?.isStarter);
    const ch = getCardDef(cd.channelId, cd.channelArtId);
    const cdStats = getDeckColorStats(cd);
    const cdTypes = getDeckTypeStats(cd);
    const cdLevels = getDeckLevelCounts(cd);
    const total = cd.cards.reduce((sum, c) => sum + c.count, 0);
    const colorSum = Math.max(
      1,
      SEVEN_COLORS.reduce((s, c) => s + cdStats[c], 0),
    );
    const lvBuckets = [
      { lbl: '0', val: cdLevels[0] ?? 0 },
      { lbl: '1', val: cdLevels[1] ?? 0 },
      { lbl: '2', val: cdLevels[2] ?? 0 },
      { lbl: '3', val: cdLevels[3] ?? 0 },
      { lbl: '4', val: cdLevels[4] ?? 0 },
      {
        lbl: '5+',
        val:
          (cdLevels[5] ?? 0) +
          (cdLevels[6] ?? 0) +
          (cdLevels[7] ?? 0) +
          (cdLevels[8] ?? 0) +
          (cdLevels[9] ?? 0) +
          (cdLevels[10] ?? 0),
      },
    ];
    const maxLv = Math.max(1, ...lvBuckets.map((b) => b.val));
    const confirming = !isStarter && confirmDeleteId === cd.id;
    const isSelected = selectionMode?.selectedDeckId === cd.id;

    return (
      <div
        key={cd.id}
        className={`deck-manager-card ${isSelected ? 'is-selected' : ''}`}
      >
        <div className="ob-card-rainbow-top" />
        <div
          className="deck-manager-card-clickable"
          onClick={() => {
            if (selectionMode) {
              selectionMode.onPickDeck(cd.id);
              onClose();
            } else {
              openDeckInView(cd, 'step3');
            }
          }}
          title={
            selectionMode
              ? 'クリックでこのデッキを選択'
              : 'クリックでデッキレシピを確認'
          }
        >
          <div className="deck-manager-card-main">
            <div className="deck-manager-thumb-wrap">
              <img
                src={ch.imageUrl}
                alt={cd.name}
                className="deck-manager-thumb"
                loading="lazy"
                decoding="async"
              />
              {isSelected && (
                <span className="deck-manager-selected-badge">選択中</span>
              )}
              {isStarter && (
                <span className="deck-manager-starter-badge">STARTER</span>
              )}
            </div>
            <div className="deck-manager-info">
              <div className="deck-manager-title">{cd.name}</div>
              <div className="deck-manager-sub">
                <ClassMarks classes={getCardClasses(ch)} size={13} />
                <span className="class-sep-slash"> / </span>
                {ch.name}
              </div>
              <div className="deck-manager-meta">
                <span
                  className="deck-manager-count"
                  style={{
                    color: total === 50 ? '#16a34a' : '#d97706',
                  }}
                >
                  {total}/50枚
                </span>
                <div className="deck-manager-types-list">
                  <div>
                    <span>LIVER</span>
                    <strong>{cdTypes.liver}</strong>
                  </div>
                  <div>
                    <span>EVENT</span>
                    <strong>{cdTypes.event}</strong>
                  </div>
                  <div>
                    <span>STAGE</span>
                    <strong>{cdTypes.stage}</strong>
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* 色の割合 & レベル分布 */}
          <div className="deck-manager-stats">
            <div className="dm-stat-block">
              <div className="dm-stat-label">色の割合</div>
              <div className="dm-color-ratio-bar">
                {SEVEN_COLORS.map((c) => {
                  const cnt = cdStats[c];
                  if (cnt <= 0) return null;
                  const pct = (cnt / colorSum) * 100;
                  return (
                    <div
                      key={c}
                      className="dm-color-ratio-seg"
                      title={`${COLOR_LABELS[c]}: ${cnt}枚 (${Math.round(pct)}%)`}
                      style={{
                        width: `${pct}%`,
                        backgroundColor: COLOR_HEX[c],
                      }}
                    />
                  );
                })}
              </div>
              <div className="dm-color-nums">
                {SEVEN_COLORS.map((c) => (
                  <div
                    key={c}
                    className="dm-color-num-item"
                    title={`${COLOR_LABELS[c]}: ${cdStats[c]}枚`}
                  >
                    <span
                      className="dm-color-dot"
                      style={{ backgroundColor: COLOR_HEX[c] }}
                    >
                      {COLOR_SHORT[c]}
                    </span>
                    <span
                      className={`dm-color-val ${cdStats[c] === 0 ? 'zero' : ''}`}
                    >
                      {cdStats[c]}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div className="dm-stat-block">
              <div className="dm-stat-label">レベル分布</div>
              <div className="dm-lv-chart">
                {lvBuckets.map((b) => {
                  const pct =
                    b.val === 0
                      ? 0
                      : Math.max(12, Math.round((b.val / maxLv) * 100));
                  return (
                    <div key={b.lbl} className="dm-lv-col">
                      <span className="dm-lv-num">{b.val}</span>
                      <div className="dm-lv-track">
                        <div
                          className="dm-lv-bar"
                          style={{ height: `${pct}%` }}
                        />
                      </div>
                      <span className="dm-lv-lbl">{b.lbl}</span>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        <div className="deck-manager-actions">
          {confirming ? (
            <>
              <span className="deck-delete-confirm-label">削除しますか？</span>
              <button
                type="button"
                className="btn-danger"
                style={{ padding: '4px 10px', fontSize: '0.75rem' }}
                onClick={() => {
                  onDelete(cd.id);
                  setConfirmDeleteId(null);
                  showToast(`「${cd.name}」を削除しました`);
                }}
              >
                削除する
              </button>
              <button
                type="button"
                className="btn-secondary"
                style={{ width: 'auto', padding: '4px 10px', fontSize: '0.75rem' }}
                onClick={() => setConfirmDeleteId(null)}
              >
                キャンセル
              </button>
            </>
          ) : isStarter ? (
            <>
              {selectionMode && (
                <button
                  type="button"
                  className="ob-btn-navy-sm"
                  style={{ flex: 1 }}
                  onClick={() => {
                    selectionMode.onPickDeck(cd.id);
                    onClose();
                  }}
                >
                  {isSelected ? '選択中' : 'このデッキを使う'}
                </button>
              )}
              <button
                type="button"
                className="ob-btn-outline-sm"
                onClick={() => handleCreateNew(cd.id)}
              >
                コピーして編集
              </button>
            </>
          ) : (
            <>
              {selectionMode && (
                <button
                  type="button"
                  className="ob-btn-navy-sm"
                  style={{ flex: 1 }}
                  onClick={() => {
                    selectionMode.onPickDeck(cd.id);
                    onClose();
                  }}
                >
                  {isSelected ? '選択中' : 'このデッキを使う'}
                </button>
              )}
              <button
                type="button"
                className={selectionMode ? 'ob-btn-outline-sm' : 'ob-btn-navy-sm'}
                style={selectionMode ? undefined : { flex: 1 }}
                onClick={() => openDeckInView(cd, 'step2')}
              >
                編集
              </button>
              <button
                type="button"
                className="ob-btn-outline-sm"
                onClick={() => openDeckInView(cd, 'step3')}
              >
                詳細
              </button>
              <button
                type="button"
                className="ob-btn-outline-sm"
                onClick={() => handleDuplicateDeck(cd)}
              >
                複製
              </button>
              <button
                type="button"
                className="btn-danger"
                style={{ padding: '5px 9px', fontSize: '0.75rem' }}
                onClick={() => setConfirmDeleteId(cd.id)}
              >
                削除
              </button>
            </>
          )}
        </div>
      </div>
    );
  };

  return (
    <div className="modal-backdrop">
      <div className="builder-shell ob-shell">
        {view === 'list' ? (
          <>
            {/* ==================== マイデッキ一覧 / デッキ選択ビュー ==================== */}
            <div className="ob-list-hero">
              <div className="ob-title-group">
                <div className="ob-title-en">
                  {selectionMode ? 'DECK SELECT' : 'DECK BUILDER'}
                </div>
                <div className="ob-title-jp">
                  {selectionMode
                    ? selectionMode.title
                    : `マイデッキ管理（${customDecks.length}件）`}
                </div>
              </div>
              <div className="ob-list-hero-actions">
                <button
                  type="button"
                  className="ob-btn-white"
                  onClick={openImportNewModal}
                >
                  <IconCode size={14} /> コードから作成
                </button>
                <button
                  type="button"
                  className="ob-btn-navy"
                  onClick={() => handleCreateNew()}
                >
                  <IconPlus size={14} /> 新規デッキ作成
                </button>
                <button
                  type="button"
                  className="ob-close-btn"
                  onClick={onClose}
                  title="閉じる"
                  aria-label="閉じる"
                >
                  <IconClose size={16} /> <span className="ob-btn-label">閉じる</span>
                </button>
              </div>
            </div>

            <div className="builder-list-body ob-list-body">
              {toast && <div className="builder-toast">{toast}</div>}

              {selectionMode ? (
                <>
                  {customDecks.length > 0 && (
                    <div className="dm-section">
                      <div className="dm-section-heading">
                        マイデッキ ({customDecks.length}件)
                      </div>
                      <div className="deck-manager-grid">
                        {customDecks.map((cd) => renderDeckSummaryCard(cd))}
                      </div>
                    </div>
                  )}

                  <div className="dm-section">
                    <div className="dm-section-heading">
                      スターターデッキ ({starterDeckDatas.length}件)
                    </div>
                    <div className="deck-manager-grid">
                      {starterDeckDatas.map((sd) =>
                        renderDeckSummaryCard(sd, { isStarter: true }),
                      )}
                    </div>
                  </div>
                </>
              ) : customDecks.length === 0 ? (
                <div className="deck-manager-empty ob-panel">
                  <div className="ob-panel-accent-top" />
                  <div style={{ marginBottom: 10, color: 'var(--navy)' }}>
                    <IconDeck size={36} />
                  </div>
                  <h3>保存済みカスタムデッキはまだありません</h3>
                  <p>
                    スターターデッキをベースにアレンジしたり、チャンネルカードからオリジナルデッキを作成できます。
                  </p>
                  <div className="deck-manager-starter-row">
                    {STARTER_DECKS.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        className="deck-starter-quick-btn"
                        onClick={() => handleCreateNew(s.id)}
                      >
                        <img src={s.channel.imageUrl} alt={s.name} />
                        <div>
                          <div className="deck-starter-quick-title">{s.id} から作成</div>
                          <div className="deck-starter-quick-sub">
                            {s.name} <ClassMarks classes={[s.cardClass]} size={13} />
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <>
                  <div className="deck-manager-grid">
                    {customDecks.map((cd) => renderDeckSummaryCard(cd))}
                  </div>

                  <div className="deck-manager-footer-bar">
                    <span className="ob-footer-hint">スターターから新規作成:</span>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {STARTER_DECKS.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          className="ob-btn-outline-sm"
                          onClick={() => handleCreateNew(s.id)}
                        >
                          <IconPlus size={12} /> {s.id} ({s.name})
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}
            </div>
          </>
        ) : view === 'step1' ? (
          <>
            {/* ==================== STEP 1: チャンネルカード選択 ==================== */}
            {renderStepWizard()}
            <div className="ob-step-scroll">
              <div className="ob-panel ob-filter-panel">
                <div className="ob-panel-accent-top" />
                <div className="ob-step1-filters">
                  <div className="ob-filter-block">
                    <div className="ob-filter-label">フリーワード検索</div>
                    <input
                      className="ob-input"
                      value={chSearch}
                      onChange={(e) => setChSearch(e.target.value)}
                      placeholder="検索ワードを入力（ライバー名・効果・タグ）"
                    />
                  </div>
                  <div className="ob-filter-block ob-filter-class-block">
                    <div className="ob-filter-label">クラス</div>
                    <div className="ob-class-row">
                      {CLASS_OPTIONS.map((cl) => (
                        <button
                          key={cl.key}
                          type="button"
                          className={`ob-class-btn ${cl.key !== 'all' ? 'is-class-item' : ''} ${chClassFilter === cl.key ? 'active' : ''}`}
                          onClick={() => setChClassFilter(cl.key)}
                          title={cl.sub ? `${cl.name} (${cl.sub})` : cl.name}
                          aria-label={cl.sub ? `${cl.name} (${cl.sub})` : cl.name}
                        >
                          {cl.key !== 'all' && (
                            <span
                              className="ob-class-icon"
                              style={{
                                color:
                                  chClassFilter === cl.key ? '#ffffff' : cl.color,
                              }}
                            >
                              {renderClassIcon(cl.key)}
                            </span>
                          )}
                          <span className="ob-class-name">{cl.name}</span>
                          {cl.sub && <span className="ob-class-sub">{cl.sub}</span>}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <div className="ob-panel-accent-bottom" />
              </div>

              <div className="ob-panel ob-result-panel">
                <div className="ob-result-head">
                  <div>
                    検索結果 <strong className="ob-result-count">{filteredChannels.length}</strong> 件
                    <span className="ob-result-sub">（クリックしてチャンネル選択 → STEP2へ）</span>
                  </div>
                </div>

                <div className="ob-channel-grid">
                  {filteredChannels.map((ch) => {
                    const isSelected = ch.id === deck.channelId;
                    const activeArt =
                      channelArtPreview[ch.id] ??
                      (isSelected ? deck.channelArtId : undefined);
                    const displayCh = getCardDef(ch.id, activeArt);
                    const variants = ch.variants ?? [];
                    const currentNo = activeArt ?? ch.id;
                    const varIdx = Math.max(
                      0,
                      variants.findIndex((v) => v.managementNo === currentNo),
                    );
                    return (
                      <div
                        key={ch.id}
                        className={`ob-channel-card ${isSelected ? 'selected' : ''}`}
                        onClick={() => handleSelectChannel(ch.id, true)}
                      >
                        <div className="ob-channel-img-wrap">
                          <img
                            src={displayCh.imageUrl}
                            alt={displayCh.name}
                            className="ob-channel-img"
                            loading="lazy"
                            decoding="async"
                          />
                          {variants.length > 1 && (
                            <>
                              <button
                                type="button"
                                className="ob-ch-art-arrow prev"
                                aria-label="前のデザイン"
                                title="前のデザインに切替"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  stepChannelArt(ch.id, -1);
                                }}
                              >
                                <IconChevronLeft size={16} />
                              </button>
                              <button
                                type="button"
                                className="ob-ch-art-arrow next"
                                aria-label="次のデザイン"
                                title="次のデザインに切替"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  stepChannelArt(ch.id, 1);
                                }}
                              >
                                <IconChevronRight size={16} />
                              </button>
                              <span className="ob-parallel-tag">
                                {displayCh.rarity} ({varIdx + 1}/{variants.length})
                              </span>
                            </>
                          )}
                        </div>
                        <div className="ob-channel-caption">
                          <strong>{ch.name}</strong>
                          <ClassMarks classes={getCardClasses(ch)} size={13} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          </>
        ) : view === 'step2' ? (
          <>
            {/* ==================== STEP 2: デッキカード選択 ==================== */}
            {renderStepWizard()}
            <div className="ob-step2-shell">
              {/* 上部コンパクト検索バー */}
              <div className="ob-panel ob-step2-searchbar">
                <div className="ob-panel-accent-top" />
                <div className="ob-step2-search-inner">
                  <input
                    className="ob-input ob-step2-search-input"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="フリーワード検索（カード名 / 番号 / #タグ / 効果 / イラストレーター）"
                  />
                  <button
                    type="button"
                    className="ob-btn-navy"
                    onClick={() => setFilterModalOpen(true)}
                  >
                    <IconSliders size={14} /> 詳細条件で絞り込み
                    {activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
                  </button>
                </div>
              </div>

              {/* 2ペイン本体（左：カタログ / 右：公式追従サイドバー） */}
              <div className="ob-step2-main">
                {/* 左：カードカタログ */}
                <div className="ob-panel ob-catalog-pane">
                  <div className="ob-result-head">
                    <div>
                      検索結果 <strong className="ob-result-count">{filteredCatalog.length}</strong> 件
                      <span className="ob-result-sub">（左クリック+1 / 右クリック-1）</span>
                    </div>
                    <div className="ob-sort-group">
                      <select
                        className="ob-sort-select"
                        value={sortKey}
                        onChange={(e) => setSortKey(e.target.value as SortKey)}
                      >
                        <option value="level">レベル順</option>
                        <option value="power">パワー順</option>
                        <option value="id">カード番号順</option>
                      </select>
                      <button
                        type="button"
                        className="ob-sort-dir-btn"
                        title={sortAsc ? '昇順' : '降順'}
                        onClick={() => setSortAsc((v) => !v)}
                      >
                        {sortAsc ? <IconSortAsc size={14} /> : <IconSortDesc size={14} />}
                      </button>
                    </div>
                  </div>

                  <div className="ob-catalog-grid">
                    {filteredCatalog.map((card) => {
                      const cnt = countOf(card.id);
                      const maxCopies = getCardMaxCopies(card);
                      const canAdd = canIncrementCard(card.id);
                      const wrongClass = !isCardCompatibleWithChannel(
                        card,
                        selectedChannel,
                      );
                      const ioBlocked =
                        isIrisOneCard(card) && cnt === 0 && irisOneCountInDeck >= 1;
                      const activeArtId = getSelectedArtId(card.id);
                      const displayCard = getCardDef(card.id, activeArtId);
                      const variants = card.variants ?? [];
                      const isParallel = Boolean(activeArtId && activeArtId !== card.id);
                      return (
                        <div
                          key={card.id}
                          className={`ob-catalog-item ${cnt > 0 ? 'in-deck' : ''} ${wrongClass ? 'disabled-class' : ''}`}
                          onMouseEnter={() => setHoveredCard(displayCard)}
                          onClick={() => {
                            if (!wrongClass) updateCount(card.id, 1);
                          }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            if (!wrongClass) updateCount(card.id, -1);
                          }}
                        >
                          <div className="ob-portrait-wrap">
                            <img
                              src={displayCard.imageUrl}
                              alt={displayCard.name}
                              className="ob-portrait-img"
                              loading="lazy"
                              decoding="async"
                            />
                            {variants.length > 1 && (
                              <button
                                type="button"
                                className={`parallel-cycle-badge ${isParallel ? 'is-parallel' : ''}`}
                                title={`イラスト切替 (${displayCard.rarity} / 全${variants.length}種)`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  cycleCardArt(card.id);
                                }}
                              >
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 3 }}>
                                  <IconSparkles size={10} />
                                  {isParallel ? displayCard.rarity : variants.length}
                                </span>
                              </button>
                            )}
                          </div>
                          <div className="ob-qty-stepper">
                            <button
                              type="button"
                              className="ob-diamond-btn"
                              disabled={cnt <= 0 || wrongClass}
                              onClick={(e) => {
                                e.stopPropagation();
                                updateCount(card.id, -1);
                              }}
                            >
                              <span><IconMinus size={11} /></span>
                            </button>
                            <div className="ob-qty-pill">
                              {cnt}/{maxCopies}
                            </div>
                            <button
                              type="button"
                              className="ob-diamond-btn"
                              disabled={!canAdd}
                              title={
                                ioBlocked
                                  ? 'IRIS ONE (IO) はデッキ全体で合計1枚までです'
                                  : undefined
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                updateCount(card.id, 1);
                              }}
                            >
                              <span><IconPlus size={11} /></span>
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {/* ホバー詳細バー（シミュレーターの強みを省スペースで常駐） */}
                  <div className="ob-hover-bar">
                    <img
                      src={hoveredCard.imageUrl}
                      alt={hoveredCard.name}
                      className="ob-hover-thumb"
                    />
                    <div className="ob-hover-body">
                      <div className="ob-hover-head">
                        <strong>{hoveredCard.name}</strong>
                        <span className="ob-hover-meta">
                          {hoveredCard.artId ?? hoveredCard.id} ({hoveredCard.rarity}) / {hoveredCard.type.toUpperCase()}
                          {hoveredCard.type !== 'channel' ? ` / Lv.${hoveredCard.level}` : ''}
                          {hoveredCard.power !== undefined ? ` / P${hoveredCard.power}` : ''}
                        </span>
                        {hoveredCard.colors.length > 0 && (
                          <span className="ob-hover-colors">
                            {hoveredCard.colors.map((c) => (
                              <span
                                key={c}
                                className="ob-color-pip-xs"
                                style={{ backgroundColor: COLOR_HEX[c] }}
                              >
                                {COLOR_SHORT[c]}
                              </span>
                            ))}
                          </span>
                        )}
                      </div>
                      <div className="ob-hover-text">
                        {hoveredCard.text || '(バニラカード)'}
                      </div>
                    </div>
                    {(hoveredCard.variants?.length ?? 0) > 1 && (
                      <div className="ob-hover-variants">
                        {hoveredCard.variants!.map((v) => {
                          const cur = getSelectedArtId(hoveredCard.id) ?? hoveredCard.id;
                          const act = v.managementNo === cur;
                          return (
                            <button
                              key={v.managementNo}
                              type="button"
                              className={`ob-variant-mini ${act ? 'active' : ''}`}
                              onClick={() => setCardArt(hoveredCard.id, v.managementNo)}
                            >
                              {v.rarity || (v.isDefault ? '通常' : '★')}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* 右：公式追従デッキサイドバー */}
                <div className="ob-deck-sidebar">
                  <div className="ob-card-rainbow-top" />
                  <div className="ob-sidebar-body">
                    {/* 選択中チャンネル */}
                    <div className="ob-sidebar-channel">
                      <div className="ob-sidebar-ch-info">
                        <span className="ob-ch-badge">CHANNEL</span>
                        <div className="ob-sidebar-ch-name">{selectedChannel.name}</div>
                        <div className="ob-sidebar-ch-sub">
                          <ClassMarks classes={getCardClasses(selectedChannel)} size={13} />
                        </div>
                        {channelVariants.length > 1 && (
                          <div className="ob-ch-art-row">
                            {channelVariants.map((v) => {
                              const cur = deck.channelArtId ?? deck.channelId;
                              return (
                                <button
                                  key={v.managementNo}
                                  type="button"
                                  className={`ob-variant-mini ${v.managementNo === cur ? 'active' : ''}`}
                                  onClick={() => setCardArt(deck.channelId, v.managementNo)}
                                >
                                  {v.rarity || (v.isDefault ? '通常' : '★')}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                      <button
                        type="button"
                        className="ob-sidebar-ch-thumb-btn"
                        title="クリックでチャンネルを変更 (STEP1)"
                        onClick={() => setView('step1')}
                        onMouseEnter={() => setHoveredCard(selectedChannel)}
                      >
                        <img
                          src={selectedChannel.imageUrl}
                          alt={selectedChannel.name}
                          className="ob-sidebar-ch-img"
                        />
                      </button>
                    </div>

                    {/* 総数 & 詳細ボタン */}
                    <div className="ob-sidebar-stats-row">
                      <div className="ob-sidebar-total-chip">
                        <IconDeck size={13} /> デッキ総数{' '}
                        <strong
                          style={{
                            color: validation.totalCards === 50 ? '#16a34a' : '#d97706',
                          }}
                        >
                          {validation.totalCards}
                        </strong>
                        /50
                      </div>
                      <button
                        type="button"
                        className="ob-btn-navy-sm"
                        onClick={() => setDetailModalOpen(true)}
                      >
                        デッキ詳細を見る
                      </button>
                    </div>

                    {/* 7色カバー（0色赤字警告を維持） */}
                    <div className="ob-sidebar-color-strip">
                      {SEVEN_COLORS.map((c) => (
                        <div key={c} className="ob-sidebar-color-item">
                          <span
                            className="ob-color-pip"
                            style={{ backgroundColor: COLOR_HEX[c] }}
                          >
                            {COLOR_SHORT[c]}
                          </span>
                          <span
                            className={`ob-sidebar-color-num ${colorStats[c] === 0 ? 'zero' : ''}`}
                          >
                            {colorStats[c]}
                          </span>
                        </div>
                      ))}
                    </div>

                    {validation.errors.length > 0 && (
                      <div className="ob-error-box">
                        {validation.errors.map((err, i) => (
                          <div key={i}>・{err}</div>
                        ))}
                      </div>
                    )}

                    {/* 採用カード 2列ミニグリッド */}
                    <div className="ob-sidebar-cards">
                      {deckEntriesOfficial.length === 0 ? (
                        <div className="ob-sidebar-empty">
                          左のカードをクリックしてデッキに追加してください。
                        </div>
                      ) : (
                        <div className="ob-mini-grid">
                          {deckEntriesOfficial.map((entry) => {
                            const def = getCardDef(entry.cardId, entry.artId);
                            const maxCopies = getCardMaxCopies(def);
                            return (
                              <div
                                key={entry.cardId}
                                className="ob-mini-card"
                                onMouseEnter={() => setHoveredCard(def)}
                              >
                                <div className="ob-portrait-wrap">
                                  <img
                                    src={def.imageUrl}
                                    alt={def.name}
                                    className="ob-portrait-img"
                                    loading="lazy"
                                    decoding="async"
                                  />
                                </div>
                                <div className="ob-qty-stepper ob-qty-stepper-sm">
                                  <button
                                    type="button"
                                    className="ob-diamond-btn"
                                    onClick={() => updateCount(entry.cardId, -1)}
                                  >
                                    <span><IconMinus size={10} /></span>
                                  </button>
                                  <div className="ob-qty-pill">
                                    {entry.count}/{maxCopies}
                                  </div>
                                  <button
                                    type="button"
                                    className="ob-diamond-btn"
                                    disabled={!canIncrementCard(entry.cardId)}
                                    onClick={() => updateCount(entry.cardId, 1)}
                                  >
                                    <span><IconPlus size={10} /></span>
                                  </button>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* サイドバー下部固定フッター */}
                  <div className="ob-sidebar-footer">
                    <button
                      type="button"
                      className="ob-btn-gray"
                      onClick={clearCards}
                    >
                      リセット
                    </button>
                    <button
                      type="button"
                      className="ob-btn-navy"
                      style={{ flex: 1 }}
                      onClick={() => setView('step3')}
                    >
                      デッキを確認・保存
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </>
        ) : (
          <>
            {/* ==================== STEP 3: デッキ保存・確認 ==================== */}
            {renderStepWizard()}
            <div className="ob-step-scroll">
              <div className="ob-panel ob-step3-panel">
                <div className="ob-step3-name-row">
                  <label className="ob-step3-name-label">デッキ名</label>
                  <input
                    className="ob-input ob-step3-name-input"
                    value={deck.name}
                    onChange={(e) => setDeck({ ...deck, name: e.target.value })}
                    placeholder="デッキ名を入力"
                  />
                  <span className="ob-step3-kinds">
                    全 {deckEntriesOfficial.length} 種類 / {validation.totalCards} 枚
                  </span>
                </div>

                {validation.errors.length > 0 && (
                  <div className="ob-error-box" style={{ marginBottom: 12 }}>
                    {validation.errors.map((err, i) => (
                      <div key={i}>・{err}</div>
                    ))}
                  </div>
                )}

                {renderOfficialSummaryBar()}

                <div className="ob-summary-grid">
                  {deckEntriesOfficial.map((entry) => {
                    const def = getCardDef(entry.cardId, entry.artId);
                    return (
                      <div
                        key={entry.cardId}
                        className="ob-summary-card"
                        title={`${def.name} (Lv.${def.level}) ×${entry.count}`}
                      >
                        <div className="ob-portrait-wrap">
                          <img
                            src={def.imageUrl}
                            alt={def.name}
                            className="ob-portrait-img"
                            loading="lazy"
                            decoding="async"
                          />
                          <div className="ob-diamond-count">
                            <span>×{entry.count}</span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="ob-step3-actions">
                  <button
                    type="button"
                    className="ob-btn-gray"
                    onClick={() => setView('step2')}
                  >
                    <IconArrowLeft size={14} /> カード選択に戻る
                  </button>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    <button
                      type="button"
                      className="ob-btn-outline"
                      onClick={openExportModal}
                    >
                      <IconCode size={14} /> デッキコード発行 / 読込
                    </button>
                    <button
                      type="button"
                      className="ob-btn-navy"
                      disabled={!validation.valid || !deck.name.trim()}
                      onClick={handleSaveAndBack}
                    >
                      <IconSave size={14} /> マイデッキに保存
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* ==================== 詳細条件で絞り込みモーダル ==================== */}
      {filterModalOpen && (
        <div className="modal-backdrop" onClick={() => setFilterModalOpen(false)}>
          <div className="ob-submodal ob-filter-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ob-submodal-head">
              <h3 style={{ display: 'inline-flex', alignItems: 'center', gap: 7 }}>
                <IconSliders size={16} /> 詳細条件で絞り込み
              </h3>
              <button
                type="button"
                className="ob-submodal-x"
                aria-label="閉じる"
                onClick={() => setFilterModalOpen(false)}
              >
                <IconClose size={18} />
              </button>
            </div>

            <div className="ob-filter-table">
              <div className="ob-filter-tr">
                <div className="ob-filter-th">フリーワード</div>
                <div className="ob-filter-td">
                  <input
                    className="ob-input"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="カード名・番号・#タグ・効果・イラストレーター"
                  />
                </div>
              </div>

              <div className="ob-filter-tr">
                <div className="ob-filter-th">収録商品</div>
                <div className="ob-filter-td">
                  <div className="ob-chip-row">
                    {[
                      ['all', 'すべて'],
                      ...(availableSetCodes.some((s) => s.startsWith('SD'))
                        ? [['SD', 'スターター (SD全体)']]
                        : []),
                      ...availableSetCodes.map((s) => [s, s]),
                    ].map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        className={`ob-chip ${setFilter === k ? 'active' : ''}`}
                        onClick={() => setSetFilter(k!)}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="ob-filter-tr">
                <div className="ob-filter-th">クラス</div>
                <div className="ob-filter-td">
                  <label className="ob-check-label">
                    <input
                      type="checkbox"
                      checked={onlySameClass}
                      onChange={(e) => setOnlySameClass(e.target.checked)}
                    />
                    選択中チャンネルと同クラスのみ（<ClassMarks classes={getCardClasses(selectedChannel)} size={13} />）
                  </label>
                </div>
              </div>

              <div className="ob-filter-tr">
                <div className="ob-filter-th">カード種類</div>
                <div className="ob-filter-td">
                  <div className="ob-chip-row">
                    {([
                      ['all', 'すべて'],
                      ['liver', 'LIVER'],
                      ['event', 'EVENT'],
                      ['stage', 'STAGE'],
                    ] as const).map(([k, lbl]) => (
                      <button
                        key={k}
                        type="button"
                        className={`ob-chip ${typeFilter === k ? 'active' : ''}`}
                        onClick={() => setTypeFilter(k)}
                      >
                        {lbl}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="ob-filter-tr">
                <div className="ob-filter-th">色</div>
                <div className="ob-filter-td">
                  <div className="ob-chip-row" style={{ marginBottom: 8 }}>
                    <button
                      type="button"
                      className={`ob-chip ${colorFilter.length === 0 ? 'active' : ''}`}
                      onClick={() => setColorFilter([])}
                    >
                      すべて
                    </button>
                    {SEVEN_COLORS.map((c) => {
                      const active = colorFilter.includes(c);
                      return (
                        <button
                          key={c}
                          type="button"
                          className={`ob-chip ob-chip-color ${active ? 'active' : ''}`}
                          onClick={() => toggleColorFilter(c)}
                        >
                          <span
                            className="ob-color-pip"
                            style={{ backgroundColor: COLOR_HEX[c] }}
                          >
                            {COLOR_SHORT[c]}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="ob-radio-row">
                    <span>検索条件:</span>
                    <label>
                      <input
                        type="radio"
                        name="colorLogic"
                        checked={colorLogic === 'AND'}
                        onChange={() => setColorLogic('AND')}
                      />
                      AND検索（完全一致）
                    </label>
                    <label>
                      <input
                        type="radio"
                        name="colorLogic"
                        checked={colorLogic === 'OR'}
                        onChange={() => setColorLogic('OR')}
                      />
                      OR検索（部分一致）
                    </label>
                  </div>
                </div>
              </div>

              <div className="ob-filter-tr">
                <div className="ob-filter-th">レベル ({minLevel}〜{maxLevel})</div>
                <div className="ob-filter-td ob-range-row">
                  <label>
                    最小
                    <input
                      type="range"
                      min={0}
                      max={10}
                      value={minLevel}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setMinLevel(v);
                        if (v > maxLevel) setMaxLevel(v);
                      }}
                    />
                  </label>
                  <label>
                    最大
                    <input
                      type="range"
                      min={0}
                      max={10}
                      value={maxLevel}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setMaxLevel(v);
                        if (v < minLevel) setMinLevel(v);
                      }}
                    />
                  </label>
                </div>
              </div>

              <div className="ob-filter-tr">
                <div className="ob-filter-th">パワー ({minPower}〜{maxPower})</div>
                <div className="ob-filter-td ob-range-row">
                  <label>
                    最小
                    <input
                      type="range"
                      min={0}
                      max={20000}
                      step={1000}
                      value={minPower}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setMinPower(v);
                        if (v > maxPower) setMaxPower(v);
                      }}
                    />
                  </label>
                  <label>
                    最大
                    <input
                      type="range"
                      min={0}
                      max={20000}
                      step={1000}
                      value={maxPower}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setMaxPower(v);
                        if (v < minPower) setMinPower(v);
                      }}
                    />
                  </label>
                </div>
              </div>
            </div>

            <div className="ob-submodal-foot">
              <button
                type="button"
                className="ob-btn-gray"
                onClick={resetFilters}
              >
                条件クリア
              </button>
              <button
                type="button"
                className="ob-btn-navy"
                onClick={() => setFilterModalOpen(false)}
              >
                検索する ({filteredCatalog.length}件)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== デッキ詳細を見るモーダル ==================== */}
      {detailModalOpen && (
        <div className="modal-backdrop" onClick={() => setDetailModalOpen(false)}>
          <div className="ob-submodal ob-detail-modal" onClick={(e) => e.stopPropagation()}>
            <div className="ob-submodal-head">
              <h3>デッキ詳細（{deck.name}）</h3>
              <button
                type="button"
                className="ob-submodal-x"
                aria-label="閉じる"
                onClick={() => setDetailModalOpen(false)}
              >
                <IconClose size={18} />
              </button>
            </div>

            {renderOfficialSummaryBar()}

            <div className="ob-detail-cards-scroll">
              {deckEntriesOfficial.length === 0 ? (
                <div className="ob-sidebar-empty">カードがまだ入っていません。</div>
              ) : (
                <div className="ob-detail-grid">
                  {deckEntriesOfficial.map((entry) => {
                    const def = getCardDef(entry.cardId, entry.artId);
                    const maxCopies = getCardMaxCopies(def);
                    return (
                      <div key={entry.cardId} className="ob-detail-card">
                        <div className="ob-portrait-wrap">
                          <img
                            src={def.imageUrl}
                            alt={def.name}
                            className="ob-portrait-img"
                            loading="lazy"
                            decoding="async"
                          />
                        </div>
                        <div className="ob-qty-stepper ob-qty-stepper-sm">
                          <button
                            type="button"
                            className="ob-diamond-btn"
                            onClick={() => updateCount(entry.cardId, -1)}
                          >
                            <span><IconMinus size={10} /></span>
                          </button>
                          <div className="ob-qty-pill">
                            {entry.count}/{maxCopies}
                          </div>
                          <button
                            type="button"
                            className="ob-diamond-btn"
                            disabled={!canIncrementCard(entry.cardId)}
                            onClick={() => updateCount(entry.cardId, 1)}
                          >
                            <span><IconPlus size={10} /></span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ==================== テキストコード入出力モーダル ==================== */}
      {textModalOpen && (
        <div className="modal-backdrop" onClick={() => setTextModalOpen(false)}>
          <div
            className="modal-card"
            style={{ maxWidth: 560, textAlign: 'left' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2 style={{ marginBottom: 8 }}>
              {textModalMode === 'import_new'
                ? 'デッキコードから新規作成'
                : 'デッキコード入出力'}
            </h2>
            <p style={{ marginBottom: 10 }}>
              {textModalMode === 'import_new'
                ? 'デッキコードを貼り付けて「インポート」すると、新しいカスタムデッキとして編集画面が開きます。'
                : '下のテキストをコピーして友達に共有したり、別レシピを貼り付けて「インポート」できます。'}
            </p>
            <textarea
              value={deckCode}
              onChange={(e) => setDeckCode(e.target.value)}
              rows={13}
              className="ob-code-textarea"
            />
            {codeMessage && (
              <div style={{ color: '#e11d48', fontSize: '0.82rem', marginBottom: 10, fontWeight: 700 }}>
                {codeMessage}
              </div>
            )}
            <div className="modal-actions">
              <button
                type="button"
                className="btn-primary"
                onClick={handleImportCode}
              >
                このテキストをインポート
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  navigator.clipboard?.writeText(deckCode);
                  setCodeMessage('クリップボードにコピーしました！');
                }}
              >
                コピー
              </button>
              <button
                type="button"
                className="btn-danger"
                onClick={() => setTextModalOpen(false)}
              >
                閉じる
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

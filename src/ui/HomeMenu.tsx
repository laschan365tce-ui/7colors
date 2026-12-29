import { useEffect, useMemo, useState } from 'react';
import {
  ClassMarks,
  IconArrowLeft,
  IconArrowRight,
  IconChevronLeft,
  IconChevronRight,
  IconPlay,
} from './Icons.tsx';
import type { CardRecord } from '../engine/cardAbilities.ts';
import { getAllMainCards, type CustomDeckData } from '../engine/deckBuilder.ts';
import { getCardDef, STARTER_DECKS } from '../engine/starterCards.ts';
import {
  getCardClasses,
  type CardDefinition,
  type PlayerId,
  type RoomSummary,
} from '../engine/types.ts';
import { CardManagerModal } from './CardManagerModal.tsx';
import { DeckBuilderModal } from './DeckBuilderModal.tsx';
import { RealColorCardModal } from './RealColorCardModal.tsx';
import { SoundControl } from './SoundControl.tsx';

interface HomeMenuProps {
  connected: boolean;
  room: RoomSummary | null;
  yourPlayerId: PlayerId | null;
  customDecks: CustomDeckData[];
  cardDbVersion: number;
  onCardsUpdated: (cards: CardRecord[]) => void;
  onSaveCustomDeck: (deck: CustomDeckData) => void;
  onDeleteCustomDeck: (deckId: string) => void;
  onJoinRoom: (
    roomId: string,
    name: string,
    deckId: string,
    customDeck?: CustomDeckData,
  ) => void;
  onSelectDeck: (deckId: string, customDeck?: CustomDeckData) => void;
  onToggleReady: () => void;
  onLeaveRoom: () => void;
  onStartLocalTest: (
    p1DeckId: string,
    p2DeckId: string,
    p1Custom?: CustomDeckData,
    p2Custom?: CustomDeckData,
    vsCpu?: boolean,
  ) => void;
}

type HomeSubScreen = 'home' | 'cpu' | 'online' | 'solo';

function buildShuffledShowcase(pool: CardDefinition[]): CardDefinition[] {
  const expanded: CardDefinition[] = pool.map((card) => {
    const variants = card.variants ?? [];
    if (variants.length > 1 && Math.random() < 0.45) {
      const v = variants[Math.floor(Math.random() * variants.length)]!;
      return getCardDef(card.id, v.managementNo);
    }
    return card;
  });
  for (let i = expanded.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [expanded[i], expanded[j]] = [expanded[j]!, expanded[i]!];
  }
  return expanded.length > 0 ? expanded : [getCardDef('NJ-SD01-002')];
}

const PLAYER_NAME_STORAGE_KEY = '7colors_player_name_v1';

function loadPlayerName(): string {
  try {
    const saved = localStorage.getItem(PLAYER_NAME_STORAGE_KEY)?.trim();
    return saved || 'プレイヤー';
  } catch {
    return 'プレイヤー';
  }
}

export function HomeMenu({
  connected,
  room,
  yourPlayerId,
  customDecks,
  cardDbVersion,
  onCardsUpdated,
  onSaveCustomDeck,
  onDeleteCustomDeck,
  onJoinRoom,
  onSelectDeck,
  onToggleReady,
  onLeaveRoom,
  onStartLocalTest,
}: HomeMenuProps) {
  const [subScreen, setSubScreen] = useState<HomeSubScreen>('home');
  const [name, setName] = useState<string>(() => loadPlayerName());
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState('');
  const [selectedDeck, setSelectedDeck] = useState('SD01');

  const startEditName = () => {
    setNameDraft(name);
    setEditingName(true);
  };

  const commitEditName = () => {
    const trimmed = nameDraft.trim() || 'プレイヤー';
    setName(trimmed);
    setEditingName(false);
    try {
      localStorage.setItem(PLAYER_NAME_STORAGE_KEY, trimmed);
    } catch {
      // ignore
    }
  };
  const [localP2Deck, setLocalP2Deck] = useState('SD04');
  const [deckPickerTarget, setDeckPickerTarget] = useState<null | 'p1' | 'p2' | 'room'>(null);
  const [builderOpen, setBuilderOpen] = useState(false);
  const [cardManagerOpen, setCardManagerOpen] = useState(false);
  const [realColorOpen, setRealColorOpen] = useState(false);

  // ランダムカードショーケース用（シャッフル済みリストで前・現在・次を表示）
  const showcaseList = useMemo(
    () => buildShuffledShowcase(getAllMainCards().filter((c) => c.type === 'liver')),
    [cardDbVersion],
  );
  const [showcaseIdx, setShowcaseIdx] = useState(0);
  const [showcasePaused, setShowcasePaused] = useState(false);

  const showcaseLen = showcaseList.length;
  const prevShowcaseCard =
    showcaseList[(showcaseIdx - 1 + showcaseLen) % showcaseLen]!;
  const showcaseCard = showcaseList[showcaseIdx % showcaseLen]!;
  const nextShowcaseCard = showcaseList[(showcaseIdx + 1) % showcaseLen]!;

  const stepShowcase = (delta: number) => {
    setShowcaseIdx((i) => (i + delta + showcaseLen) % showcaseLen);
  };

  useEffect(() => {
    if (room || subScreen !== 'home' || builderOpen || cardManagerOpen || showcasePaused) {
      return;
    }
    const timer = window.setInterval(() => {
      setShowcaseIdx((i) => (i + 1) % showcaseLen);
    }, 5000);
    return () => window.clearInterval(timer);
  }, [room, subScreen, builderOpen, cardManagerOpen, showcasePaused, showcaseLen]);

  const meInRoom = room?.players.find((p) => p.id === yourPlayerId);
  const findCustom = (id: string) => customDecks.find((d) => d.id === id);

  const handleDeleteCustomDeck = (deckId: string) => {
    onDeleteCustomDeck(deckId);
    if (selectedDeck === deckId) setSelectedDeck('SD01');
    if (localP2Deck === deckId) setLocalP2Deck('SD04');
  };

  const allDeckOptions = useMemo(
    () => [
      ...STARTER_DECKS.map((d) => ({
        id: d.id,
        name: d.name,
        classes: [d.cardClass],
        sub: d.subtitle,
        imageUrl: d.channel.imageUrl,
        isCustom: false,
      })),
      ...customDecks.map((cd) => {
        const ch = getCardDef(cd.channelId, cd.channelArtId);
        return {
          id: cd.id,
          name: `★ ${cd.name}`,
          classes: getCardClasses(ch),
          sub: 'カスタム50枚',
          imageUrl: ch.imageUrl,
          isCustom: true,
        };
      }),
    ],
    [customDecks, cardDbVersion],
  );

  const activeDeckOpt =
    allDeckOptions.find((d) => d.id === selectedDeck) ?? allDeckOptions[0]!;

  const applyDeckSelection = (target: 'p1' | 'p2' | 'room', deckId: string, customOverride?: CustomDeckData) => {
    if (target === 'room') {
      setSelectedDeck(deckId);
      onSelectDeck(deckId, customOverride ?? findCustom(deckId));
    } else if (target === 'p1') {
      setSelectedDeck(deckId);
    } else {
      setLocalP2Deck(deckId);
    }
  };

  const getTargetDeckId = (target: 'p1' | 'p2' | 'room') => {
    if (target === 'room') return meInRoom?.deckId ?? selectedDeck;
    return target === 'p1' ? selectedDeck : localP2Deck;
  };

  const stepDeck = (target: 'p1' | 'p2' | 'room', delta: number) => {
    const currentId = getTargetDeckId(target);
    const idx = allDeckOptions.findIndex((d) => d.id === currentId);
    const len = allDeckOptions.length;
    if (len === 0) return;
    const nextIdx = ((idx === -1 ? 0 : idx) + delta + len) % len;
    const next = allDeckOptions[nextIdx];
    if (!next) return;
    applyDeckSelection(target, next.id);
  };

  const renderDeckCarousel = (target: 'p1' | 'p2' | 'room') => {
    const currentId = getTargetDeckId(target);
    const activeIdx = Math.max(
      0,
      allDeckOptions.findIndex((d) => d.id === currentId),
    );
    const opt = allDeckOptions[activeIdx] ?? allDeckOptions[0]!;

    return (
      <div className="deck-carousel">
        <div className="deck-carousel-stage">
          <button
            type="button"
            className="deck-carousel-arrow"
            aria-label="前のデッキ"
            onClick={() => stepDeck(target, -1)}
          >
            <IconChevronLeft size={20} />
          </button>

          <button
            type="button"
            className="deck-carousel-card"
            onClick={() => setDeckPickerTarget(target)}
            title="クリックで一覧から選択"
          >
            <img
              src={opt.imageUrl}
              alt={opt.name}
              className="deck-carousel-img"
            />
            <span className="deck-carousel-hint">一覧から選択</span>
          </button>

          <button
            type="button"
            className="deck-carousel-arrow"
            aria-label="次のデッキ"
            onClick={() => stepDeck(target, 1)}
          >
            <IconChevronRight size={20} />
          </button>
        </div>

        <div className="deck-carousel-meta">
          <strong className="deck-carousel-name">{opt.name}</strong>
          <span className="deck-carousel-sub">
            <ClassMarks classes={opt.classes} size={13} />
            <span className="class-sep-slash"> / </span>
            {opt.sub}
          </span>
        </div>

        <div className="deck-carousel-dots">
          {allDeckOptions.map((d, i) => (
            <button
              key={d.id}
              type="button"
              className={`deck-carousel-dot ${i === activeIdx ? 'active' : ''}`}
              title={d.name}
              onClick={() => applyDeckSelection(target, d.id)}
            />
          ))}
        </div>
      </div>
    );
  };

  return (
    <div className="lobby-viewport">
      {/* ==================== トップナビバー ==================== */}
      <header className="lobby-topbar">
        <div
          className="lobby-brand"
          onClick={() => {
            if (!room) setSubScreen('home');
          }}
          style={{ cursor: room ? 'default' : 'pointer' }}
        >
          <span className="lobby-brand-bar" />
          <div>
            <a
              className="lobby-brand-en"
              href="https://www.takaratomy.co.jp/products/nijisanji-7colors/"
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              title="にじさんじ 7 Colors Card Game 公式サイトを開く"
            >
              NIJISANJI 7 COLORS
            </a>
            <div className="lobby-brand-sub">CARD GAME SIMULATOR</div>
          </div>
        </div>

        <div className="lobby-topbar-right">
          <SoundControl inline />
          <span
            className={`lobby-conn-pill ${connected ? 'online' : 'offline'}`}
            title={connected ? 'サーバー接続中' : 'オフライン'}
            aria-label={connected ? 'サーバー接続中' : 'オフライン'}
          >
            <span className="lobby-conn-dot" />
            <span className="lobby-conn-text">
              {connected ? 'サーバー接続中' : 'オフライン'}
            </span>
          </span>
          {editingName ? (
            <form
              className="lobby-player-edit-form"
              onSubmit={(e) => {
                e.preventDefault();
                commitEditName();
              }}
            >
              <input
                type="text"
                className="lobby-player-edit-input"
                value={nameDraft}
                maxLength={20}
                autoFocus
                placeholder="プレイヤー名"
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={commitEditName}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    setEditingName(false);
                  }
                }}
              />
            </form>
          ) : (
            <button
              type="button"
              className="lobby-player-pill lobby-player-pill-btn"
              onClick={startEditName}
              title="クリックしてプレイヤー名を変更"
            >
              {name || 'プレイヤー'}
            </button>
          )}
          <a
            href="https://www.takaratomy.co.jp/products/nijisanji-7colors/rule-qa/"
            target="_blank"
            rel="noopener noreferrer"
            className="lobby-rule-btn"
          >
            ルール
          </a>
        </div>
      </header>

      {/* ==================== メインコンテンツ ==================== */}
      {room ? (
        /* ---------- オンライン待機ルーム ---------- */
        <main className="lobby-sub-stage">
          <div className="panel lobby-sub-card">
            <h2>オンライン対戦ルーム</h2>
            <p style={{ fontSize: '0.85rem', color: 'var(--text-muted)', marginBottom: 16 }}>
              対戦相手の入室を待っています。両者が準備完了すると対戦が始まります。
            </p>

            <div className="lobby-online-grid">
              <div className="lobby-online-left">
                <div>
                  {room.players.map((p) => {
                    const opt = allDeckOptions.find((d) => d.id === p.deckId);
                    return (
                      <div key={p.id} className="room-player-row">
                        <div>
                          <strong>
                            {p.name} {p.id === yourPlayerId ? '(あなた)' : ''}
                          </strong>
                          <div style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
                            デッキ: {opt?.name ?? p.deckId}
                          </div>
                        </div>
                        <span className={`badge ${p.ready ? 'badge-ready' : 'badge-wait'}`}>
                          {p.ready ? '準備OK' : '待機中'}
                        </span>
                      </div>
                    );
                  })}
                  {room.players.length < 2 && (
                    <div className="room-player-row" style={{ opacity: 0.7 }}>
                      <span>対戦相手の入室を待っています...</span>
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', gap: 10, marginTop: 'auto' }}>
                  <button
                    type="button"
                    className="btn-primary"
                    style={{ flex: 1, width: 'auto' }}
                    onClick={onToggleReady}
                  >
                    {meInRoom?.ready ? '準備完了をキャンセル' : '準備完了にする'}
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    onClick={onLeaveRoom}
                  >
                    退室
                  </button>
                </div>
              </div>

              <div className="lobby-matchup-side">
                <div className="lobby-matchup-tag p1">あなたの使用デッキ</div>
                {renderDeckCarousel('room')}
              </div>
            </div>
          </div>
        </main>
      ) : subScreen === 'home' ? (
        /* ---------- ゲームホーム画面（左：ランダムカード / 右：メニュー） ---------- */
        <main className="lobby-hero-split">
          {/* 左半分：ランダムカードショーケース */}
          <section
            className="lobby-showcase"
            onMouseEnter={() => setShowcasePaused(true)}
            onMouseLeave={() => setShowcasePaused(false)}
          >
            {/* 背後にうっすら広がるカードアート */}
            <div
              key={`bg-${showcaseIdx}`}
              className="lobby-showcase-bg"
              style={{ backgroundImage: `url(${showcaseCard.imageUrl})` }}
            />

            <div className="lobby-coverflow">
              {/* 1つ前のカード（左奥） */}
              <button
                type="button"
                className="lobby-cf-side lobby-cf-prev"
                onClick={() => stepShowcase(-1)}
                title={`前のカード: ${prevShowcaseCard.name}`}
              >
                <img
                  src={prevShowcaseCard.imageUrl}
                  alt={prevShowcaseCard.name}
                  className="lobby-showcase-card-img"
                />
              </button>

              {/* 現在のカード（中央主役） */}
              <div
                key={`card-${showcaseIdx}`}
                className="lobby-showcase-card-wrap"
                onClick={() => stepShowcase(1)}
                title="クリックで次のカードへ"
              >
                <img
                  src={showcaseCard.imageUrl}
                  alt={showcaseCard.name}
                  className="lobby-showcase-card-img"
                />
              </div>

              {/* 1つ後のカード（右奥） */}
              <button
                type="button"
                className="lobby-cf-side lobby-cf-next"
                onClick={() => stepShowcase(1)}
                title={`次のカード: ${nextShowcaseCard.name}`}
              >
                <img
                  src={nextShowcaseCard.imageUrl}
                  alt={nextShowcaseCard.name}
                  className="lobby-showcase-card-img"
                />
              </button>
            </div>

            {/* 左下：控えめな使用中デッキフローティングバー */}
            <div className="lobby-active-deck-pill">
              <img
                src={activeDeckOpt.imageUrl}
                alt={activeDeckOpt.name}
                className="lobby-active-deck-thumb"
              />
              <div className="lobby-active-deck-info">
                <span className="lobby-active-deck-label">使用中デッキ</span>
                <strong>{activeDeckOpt.name}</strong>
              </div>
              <button
                type="button"
                className="lobby-active-deck-btn"
                onClick={() => setDeckPickerTarget('p1')}
              >
                変更
              </button>
            </div>
          </section>

          {/* 右半分：モード選択メニュー */}
          <section className="lobby-menu-col">
            <div className="lobby-menu-stack">
              <button
                type="button"
                className="lobby-tile lobby-tile-primary"
                onClick={() => setSubScreen('cpu')}
              >
                <div className="lobby-tile-stripe" />
                <div className="lobby-tile-body">
                  <span className="lobby-tile-en">SOLO BATTLE</span>
                  <span className="lobby-tile-title">CPU対戦</span>
                  <span className="lobby-tile-desc">
                    自動判断AIとすぐに対戦・デッキ回し
                  </span>
                </div>
                <span className="lobby-tile-arrow">
                  <IconPlay size={22} />
                </span>
              </button>

              <button
                type="button"
                className="lobby-tile lobby-tile-light"
                onClick={() => setSubScreen('online')}
              >
                <div className="lobby-tile-body">
                  <span className="lobby-tile-en">ONLINE MATCH</span>
                  <span className="lobby-tile-title">オンライン対戦</span>
                  <span className="lobby-tile-desc">
                    オンラインで対戦相手とマッチング
                  </span>
                </div>
                <span className="lobby-tile-badge">
                  対戦へ <IconArrowRight size={13} />
                </span>
              </button>

              <div className="lobby-tile-row">
                <button
                  type="button"
                  className="lobby-tile lobby-tile-sub"
                  onClick={() => setBuilderOpen(true)}
                >
                  <span className="lobby-tile-en">DECK BUILDER</span>
                  <span className="lobby-tile-title">デッキ編成</span>
                  <span className="lobby-tile-desc">
                    マイデッキ {customDecks.length}件・構築
                  </span>
                </button>

                <button
                  type="button"
                  className="lobby-tile lobby-tile-sub"
                  onClick={() => setSubScreen('solo')}
                >
                  <span className="lobby-tile-en">FREE PRACTICE</span>
                  <span className="lobby-tile-title">一人二役</span>
                  <span className="lobby-tile-desc">
                    先攻・後攻を両面操作
                  </span>
                </button>
              </div>

              <button
                type="button"
                className="lobby-tile lobby-tile-light"
                onClick={() => setCardManagerOpen(true)}
              >
                <div className="lobby-tile-body">
                  <span className="lobby-tile-en">CARD MANAGER</span>
                  <span className="lobby-tile-title">カード管理</span>
                  <span className="lobby-tile-desc">
                    公式DB同期・カード編集・効果タグ管理
                  </span>
                </div>
                <span className="lobby-tile-badge">
                  管理へ <IconArrowRight size={13} />
                </span>
              </button>

              <button
                type="button"
                className="lobby-tile lobby-tile-light mobile-only-tile"
                onClick={() => setRealColorOpen(true)}
              >
                <div className="lobby-tile-body">
                  <span className="lobby-tile-en">REAL PLAY</span>
                  <span className="lobby-tile-title">カラーカード</span>
                  <span className="lobby-tile-desc">
                    リアル対戦用・7色ライン＆にじエリア
                  </span>
                </div>
                <span className="lobby-tile-badge">
                  開く <IconArrowRight size={13} />
                </span>
              </button>
            </div>
          </section>
        </main>
      ) : subScreen === 'online' ? (
        /* ---------- オンライン対戦 入室画面 ---------- */
        <main className="lobby-sub-stage">
          <div className="panel lobby-sub-card lobby-online-entry-card">
            <div className="lobby-sub-header lobby-online-entry-header">
              <button
                type="button"
                className="btn-secondary lobby-sub-back"
                onClick={() => setSubScreen('home')}
              >
                <IconArrowLeft size={14} /> ホームへ
              </button>
              <h2>オンライン対戦</h2>
              <span
                className={`lobby-online-status-chip ${connected ? 'online' : 'offline'}`}
              >
                <span className="lobby-conn-dot" />
                {connected
                  ? 'サーバー接続済み'
                  : '未接続 (npm run server を起動してください)'}
              </span>
            </div>

            <div className="lobby-online-entry-body">
              <div className="lobby-matchup-side">
                <div className="lobby-matchup-tag p1">あなたの使用デッキ</div>
                {renderDeckCarousel('p1')}
              </div>

              <div className="lobby-online-entry-footer">
                <p className="lobby-online-entry-note">
                  空きルームがあれば自動で合流し、なければ新しい対戦ルームを作成します。
                </p>
                <button
                  type="button"
                  className="btn-primary lobby-online-join-btn"
                  disabled={!connected}
                  onClick={() =>
                    onJoinRoom('', name, selectedDeck, findCustom(selectedDeck))
                  }
                >
                  マッチングに参加する
                </button>
              </div>
            </div>
          </div>
        </main>
      ) : (
        /* ---------- CPU対戦 / 一人二役テスト 準備画面 ---------- */
        <main className="lobby-sub-stage">
          <div className="panel lobby-sub-card">
            <div className="lobby-sub-header">
              <button
                type="button"
                className="btn-secondary lobby-sub-back"
                onClick={() => setSubScreen('home')}
              >
                <IconArrowLeft size={14} /> ホームへ
              </button>
              <h2>
                {subScreen === 'cpu'
                  ? 'CPU対戦'
                  : '一人二役テスト対戦'}
              </h2>
            </div>

            <div className="lobby-matchup-grid">
              <div className="lobby-matchup-side">
                <div className="lobby-matchup-tag p1">
                  {subScreen === 'cpu' ? 'あなた (Player 1)' : 'Player 1'}
                </div>
                {renderDeckCarousel('p1')}
              </div>

              <div className="lobby-matchup-vs">VS</div>

              <div className="lobby-matchup-side">
                <div className="lobby-matchup-tag p2">
                  {subScreen === 'cpu' ? 'CPU (Player 2)' : 'Player 2'}
                </div>
                {renderDeckCarousel('p2')}
              </div>
            </div>

            <button
              type="button"
              className="btn-primary"
              style={{ marginTop: 18, padding: '13px 16px', fontSize: '1rem' }}
              onClick={() =>
                onStartLocalTest(
                  selectedDeck,
                  localP2Deck,
                  findCustom(selectedDeck),
                  findCustom(localP2Deck),
                  subScreen === 'cpu',
                )
              }
            >
              {subScreen === 'cpu' ? 'CPU対戦を開始する' : 'ローカル対戦を開始する'}
            </button>
          </div>
        </main>
      )}

      {/* ==================== デッキ選択モーダル（編集もそのまま可能） ==================== */}
      {deckPickerTarget && (
        <DeckBuilderModal
          customDecks={customDecks}
          selectionMode={{
            title:
              deckPickerTarget === 'p2'
                ? '相手デッキを選択 (Player 2)'
                : '使用デッキを選択 (あなた)',
            selectedDeckId: getTargetDeckId(deckPickerTarget),
            onPickDeck: (deckId) => {
              applyDeckSelection(deckPickerTarget, deckId);
            },
          }}
          onSave={(deck) => {
            onSaveCustomDeck(deck);
            applyDeckSelection(deckPickerTarget, deck.id, deck);
          }}
          onDelete={handleDeleteCustomDeck}
          onClose={() => setDeckPickerTarget(null)}
        />
      )}

      {/* ==================== デッキビルダーモーダル ==================== */}
      {builderOpen && (
        <DeckBuilderModal
          customDecks={customDecks}
          onSave={(deck) => {
            onSaveCustomDeck(deck);
            setSelectedDeck(deck.id);
          }}
          onDelete={handleDeleteCustomDeck}
          onClose={() => setBuilderOpen(false)}
        />
      )}

      {/* ==================== カード管理モーダル ==================== */}
      {cardManagerOpen && (
        <CardManagerModal
          onClose={() => setCardManagerOpen(false)}
          onCardsUpdated={onCardsUpdated}
        />
      )}

      {/* ==================== スマホ専用 リアル対戦用カラーカード ==================== */}
      {realColorOpen && (
        <RealColorCardModal onClose={() => setRealColorOpen(false)} />
      )}

      {/* ==================== 右下 7 Colors コーナー装飾 ==================== */}
      <div className="lobby-corner-deco" aria-hidden="true">
        <div className="lobby-corner-bars">
          <span style={{ background: '#ef4444' }} />
          <span style={{ background: '#f97316' }} />
          <span style={{ background: '#facc15' }} />
          <span style={{ background: '#22c55e' }} />
          <span style={{ background: '#38bdf8' }} />
          <span style={{ background: '#2563eb' }} />
          <span style={{ background: '#a855f7' }} />
        </div>
      </div>
    </div>
  );
}

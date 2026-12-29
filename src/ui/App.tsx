import { useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import {
  CPU_PERSONALITY_LABELS,
  decideCpuAction,
  getFallbackCpuAction,
  isCpuTurn,
  MAX_CPU_ACTIONS_PER_TURN,
  resolveCpuPersonality,
  type CpuPersonality,
} from '../engine/cpu.ts';
import type { CardRecord } from '../engine/cardAbilities.ts';
import type { CustomDeckData } from '../engine/deckBuilder.ts';
import {
  canCardActivateMain,
  getActivateMainLabel,
  getActivateTargetScope,
  getFieldCardCostValue,
  getPlayTargetScope,
} from '../engine/effects/index.ts';
import { getCancelDefenseOptions } from '../engine/effects/declarativeEngine.ts';
import {
  applyAction,
  createGameState,
  getVisibleState,
  opponentOf,
} from '../engine/gameEngine.ts';
import { getCardDef, getStarterDeck, replaceCardDatabase } from '../engine/starterCards.ts';
import {
  COLOR_HEX,
  COLOR_LABELS,
  COLOR_SHORT,
  PHASE_LABELS,
  SEVEN_COLORS,
  type CardDefinition,
  type CardInstance,
  type GameAction,
  type GameState,
  type Phase,
  type PlayerId,
  type RoomSummary,
  type VisibleCardInstance,
  type VisibleGameState,
} from '../engine/types.ts';
import { ChoiceModal } from './ChoiceModal.tsx';
import { HomeMenu } from './HomeMenu.tsx';
import { IconClose } from './Icons.tsx';
import { SoundControl } from './SoundControl.tsx';
import { soundManager, type SeId } from './soundManager.ts';

interface PendingPlay {
  cardInstanceId: string;
  cardDef: CardDefinition;
  fromSet: boolean;
  costCardIds: string[];
  targetScope: 'none' | 'my_field' | 'opp_field';
  step: 'cost' | 'target';
}

interface PendingStageTarget {
  stageDef: CardDefinition;
}

type MobileInspectTarget =
  | { kind: 'hand'; card: VisibleCardInstance; def: CardDefinition }
  | { kind: 'set'; card: VisibleCardInstance; def: CardDefinition }
  | { kind: 'my_field'; card: CardInstance; def: CardDefinition }
  | { kind: 'opp_field'; card: CardInstance; def: CardDefinition }
  | { kind: 'info'; def: CardDefinition; instance?: CardInstance | null };

function useIsMobilePortrait(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.matchMedia('(max-width: 768px)').matches : false,
  );
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);
  return isMobile;
}

const PHASE_ORDER: Phase[] = ['start', 'main', 'action', 'set', 'end'];
const CUSTOM_DECKS_KEY = '7colors_custom_decks_v1';
const CLIENT_ID_KEY = '7colors_client_id_v1';

function getOrCreateClientId(): string {
  try {
    let id = localStorage.getItem(CLIENT_ID_KEY);
    if (!id) {
      id = `user-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      localStorage.setItem(CLIENT_ID_KEY, id);
    }
    return id;
  } catch {
    return 'default';
  }
}

function mergeDecksById(
  base: CustomDeckData[],
  incoming: CustomDeckData[],
): CustomDeckData[] {
  const map = new Map<string, CustomDeckData>();
  for (const d of base) map.set(d.id, d);
  for (const d of incoming) map.set(d.id, d);
  return Array.from(map.values());
}

function loadCustomDecks(): CustomDeckData[] {
  try {
    const raw = localStorage.getItem(CUSTOM_DECKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CustomDeckData[]) : [];
  } catch {
    return [];
  }
}

export function App() {
  const socketRef = useRef<Socket | null>(null);
  const [connected, setConnected] = useState(false);
  const [room, setRoom] = useState<RoomSummary | null>(null);
  const [yourPlayerId, setYourPlayerId] = useState<PlayerId | null>(null);
  const [onlineState, setOnlineState] = useState<VisibleGameState | null>(null);
  const [customDecks, setCustomDecks] = useState<CustomDeckData[]>(loadCustomDecks);
  const [cardDbVersion, setCardDbVersion] = useState(0);

  const handleCardsUpdated = (cards: CardRecord[]) => {
    replaceCardDatabase(cards);
    setCardDbVersion((v) => v + 1);
  };

  useEffect(() => {
    let active = true;
    fetch('/api/cards')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (active && data?.ok && Array.isArray(data.cards)) {
          replaceCardDatabase(data.cards as CardRecord[]);
          setCardDbVersion((v) => v + 1);
        }
      })
      .catch(() => {
        // サーバー未起動時は同梱フォールバックデータで動作
      });
    return () => {
      active = false;
    };
  }, []);

  // ローカル対戦（CPU対戦 / 一人二役）モード用
  const [localGame, setLocalGame] = useState<GameState | null>(null);
  const [localViewer, setLocalViewer] = useState<PlayerId>('p1');
  const [localConfig, setLocalConfig] = useState<{
    p1DeckId: string;
    p2DeckId: string;
    p1Custom?: CustomDeckData;
    p2Custom?: CustomDeckData;
    vsCpu: boolean;
    cpuPersonality: CpuPersonality;
  } | null>(null);
  const cpuTurnTrackerRef = useRef<{ turn: number; active: PlayerId; count: number }>({
    turn: 0,
    active: 'p1',
    count: 0,
  });

  // UI操作状態
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [actionBanner, setActionBanner] = useState<string | null>(null);
  const [turnCutin, setTurnCutin] = useState<{
    id: number;
    label: string;
    sub: string;
    variant: 'your' | 'opp' | 'end';
  } | null>(null);
  const lastTurnBannerKeyRef = useRef<string>('');
  const turnCutinTimersRef = useRef<number[]>([]);
  const [revealPopup, setRevealPopup] = useState<{
    id: number;
    title: string;
    cardIds: string[];
  } | null>(null);
  const lastLogIdRef = useRef<number>(0);
  const lastSoundLogIdRef = useRef<number>(0);
  const lastGameOverRef = useRef<boolean>(false);
  const lastRevealIdRef = useRef<number>(0);
  const actionBannerTimerRef = useRef<number | null>(null);
  const revealPopupTimerRef = useRef<number | null>(null);

  const dismissActionBanner = () => {
    if (actionBannerTimerRef.current !== null) {
      window.clearTimeout(actionBannerTimerRef.current);
      actionBannerTimerRef.current = null;
    }
    setActionBanner(null);
  };

  const dismissRevealPopup = () => {
    if (revealPopupTimerRef.current !== null) {
      window.clearTimeout(revealPopupTimerRef.current);
      revealPopupTimerRef.current = null;
    }
    setRevealPopup(null);
  };

  useEffect(() => {
    return () => {
      if (actionBannerTimerRef.current !== null) {
        window.clearTimeout(actionBannerTimerRef.current);
      }
      if (revealPopupTimerRef.current !== null) {
        window.clearTimeout(revealPopupTimerRef.current);
      }
    };
  }, []);
  const [previewCard, setPreviewCard] = useState<CardDefinition | null>(null);
  const [previewInstance, setPreviewInstance] = useState<CardInstance | null>(null);
  const [zoomedCard, setZoomedCard] = useState<CardDefinition | null>(null);

  useEffect(() => {
    if (!zoomedCard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setZoomedCard(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomedCard]);

  const currentPhaseKey = onlineState
    ? `${onlineState.turn}-${onlineState.phase}-${onlineState.activePlayer}`
    : localGame
      ? `${localGame.turn}-${localGame.phase}-${localGame.activePlayer}`
      : '';

  useEffect(() => {
    setMobileInspect(null);
  }, [currentPhaseKey]);
  const [pendingPlay, setPendingPlay] = useState<PendingPlay | null>(null);
  const [pendingStageTarget, setPendingStageTarget] =
    useState<PendingStageTarget | null>(null);
  const [selectedAttackerId, setSelectedAttackerId] = useState<string | null>(null);
  const [logModalOwner, setLogModalOwner] = useState<PlayerId | null>(null);
  const [logTab, setLogTab] = useState<'all' | 'plays'>('all');
  const isMobilePortrait = useIsMobilePortrait();
  const [mobileInspect, setMobileInspect] = useState<MobileInspectTarget | null>(null);
  const [mobileLogOpen, setMobileLogOpen] = useState(false);

  const showError = (msg: string) => {
    soundManager.playSe('error');
    setErrorMsg(msg);
    setTimeout(() => {
      setErrorMsg((prev) => (prev === msg ? null : prev));
    }, 3500);
  };

  const clientIdRef = useRef<string>(getOrCreateClientId());

  // 起動時にサーバー保存済みデッキを読み込み、ローカルのデッキとIDマージする（絶対にローカルを上書き消去しない）
  useEffect(() => {
    const uid = encodeURIComponent(clientIdRef.current);
    fetch(`/api/decks?user=${uid}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { decks?: CustomDeckData[] } | null) => {
        if (data?.decks && data.decks.length > 0) {
          setCustomDecks((prev) => {
            const merged = mergeDecksById(prev, data.decks!);
            localStorage.setItem(CUSTOM_DECKS_KEY, JSON.stringify(merged));
            return merged;
          });
        }
      })
      .catch(() => {});
  }, []);

  const handleSaveCustomDeck = (deck: CustomDeckData) => {
    setCustomDecks((prev) => {
      const next = [...prev.filter((d) => d.id !== deck.id), deck];
      localStorage.setItem(CUSTOM_DECKS_KEY, JSON.stringify(next));
      return next;
    });
    fetch('/api/decks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user: clientIdRef.current,
        action: 'upsert',
        deck,
      }),
    }).catch(() => {});
  };

  const handleDeleteCustomDeck = (deckId: string) => {
    setCustomDecks((prev) => {
      const next = prev.filter((d) => d.id !== deckId);
      localStorage.setItem(CUSTOM_DECKS_KEY, JSON.stringify(next));
      return next;
    });
    fetch('/api/decks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        user: clientIdRef.current,
        action: 'delete',
        deckId,
      }),
    }).catch(() => {});
  };

  useEffect(() => {
    const socket = io();
    socketRef.current = socket;

    socket.on('connect', () => setConnected(true));
    socket.on('disconnect', () => setConnected(false));

    socket.on(
      'room:update',
      (payload: { room: RoomSummary; yourPlayerId: PlayerId }) => {
        setRoom(payload.room);
        setYourPlayerId(payload.yourPlayerId);
      },
    );

    socket.on('game:state', (state: VisibleGameState) => {
      setOnlineState(state);
      setPendingPlay(null);
      setSelectedAttackerId(null);
    });

    socket.on('game:error', (msg: string) => {
      showError(msg);
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  const visibleState: VisibleGameState | null = useMemo(() => {
    if (localGame) {
      return getVisibleState(localGame, localViewer);
    }
    return onlineState;
  }, [localGame, localViewer, onlineState]);

  // ターン遷移カットインアニメーション（TURN END → OPPONENT TURN / YOUR TURN）
  useEffect(() => {
    const clearTimers = () => {
      for (const t of turnCutinTimersRef.current) window.clearTimeout(t);
      turnCutinTimersRef.current = [];
    };

    if (!visibleState || visibleState.phase === 'mulligan' || visibleState.phase === 'gameover') {
      if (!visibleState) {
        lastTurnBannerKeyRef.current = '';
        clearTimers();
        setTurnCutin(null);
      }
      return;
    }

    const key = `${visibleState.turn}:${visibleState.activePlayer}`;
    if (lastTurnBannerKeyRef.current === key) return;
    const prevKey = lastTurnBannerKeyRef.current;
    lastTurnBannerKeyRef.current = key;

    clearTimers();
    const isMine = visibleState.activePlayer === visibleState.viewer;
    const activeName = visibleState.players[visibleState.activePlayer].name;
    const baseId = Date.now();

    const showMainTurn = () => {
      setTurnCutin({
        id: baseId + 1,
        label: isMine ? 'YOUR TURN' : 'OPPONENT TURN',
        sub: isMine ? `TURN ${visibleState.turn}` : `TURN ${visibleState.turn} · ${activeName}`,
        variant: isMine ? 'your' : 'opp',
      });
      const hideTimer = window.setTimeout(() => {
        setTurnCutin((cur) => (cur?.id === baseId + 1 ? null : cur));
      }, 1050);
      turnCutinTimersRef.current.push(hideTimer);
    };

    // 2ターン目以降のターン切替時は軽く TURN END を挟む
    if (prevKey !== '') {
      const prevTurn = Math.max(1, visibleState.turn - 1);
      setTurnCutin({
        id: baseId,
        label: 'TURN END',
        sub: `TURN ${prevTurn}`,
        variant: 'end',
      });
      const nextTimer = window.setTimeout(showMainTurn, 520);
      turnCutinTimersRef.current.push(nextTimer);
    } else {
      showMainTurn();
    }

    return clearTimers;
  }, [
    visibleState?.turn,
    visibleState?.activePlayer,
    visibleState?.phase,
    visibleState?.viewer,
  ]);

  // ホーム画面へ戻ったときに効果音トラッキングをリセット
  useEffect(() => {
    if (!visibleState) {
      lastSoundLogIdRef.current = 0;
      lastGameOverRef.current = false;
    }
  }, [Boolean(visibleState)]);

  // ゲーム状態・ログに応じた効果音再生
  useEffect(() => {
    if (!visibleState) return;

    if (visibleState.phase === 'gameover') {
      if (!lastGameOverRef.current) {
        lastGameOverRef.current = true;
        soundManager.playSe(
          visibleState.winner === visibleState.viewer ? 'victory' : 'defeat',
        );
      }
      return;
    }
    lastGameOverRef.current = false;

    if (visibleState.logs.length === 0) return;
    const latest = visibleState.logs[visibleState.logs.length - 1]!;
    if (lastSoundLogIdRef.current === 0) {
      // 試合開始直後は初回のログまとめをスキップして開始音だけ鳴らす
      lastSoundLogIdRef.current = latest.id;
      soundManager.playSe(
        visibleState.activePlayer === visibleState.viewer ? 'turnStart' : 'turnEnemy',
      );
      return;
    }
    if (latest.id <= lastSoundLogIdRef.current) return;

    const newLogs = visibleState.logs.filter((l) => l.id > lastSoundLogIdRef.current);
    lastSoundLogIdRef.current = latest.id;

    const pickSe = (): SeId | null => {
      const joined = newLogs.map((l) => l.message).join('\n');
      // 1. トリガー発動（最優先のサプライズ演出）
      if (joined.includes('【トリガー発動】')) return 'trigger';
      // 2. カラーコール失敗・中止（成功音に誤判定しないよう先にチェック）
      if (
        joined.includes('カラーコール失敗') ||
        joined.includes('SPコール失敗') ||
        joined.includes('カラーコールを中止')
      ) {
        return 'callMiss';
      }
      // 3. SPコール / カラーコール成功
      if (joined.includes('SPコール')) return 'spCall';
      if (joined.includes('カラーコール') || joined.includes('すべての色を得')) return 'colorCall';
      // 4. バトル結果（撃破・相打ち・返り討ち・パワー0破壊）
      if (
        joined.includes('撃破') ||
        joined.includes('相打ち') ||
        joined.includes('返り討ち') ||
        joined.includes('パワー0以下になったためログに')
      ) {
        return 'ko';
      }
      // 5. ブロック・身代わり・攻撃/バトル中止
      if (
        joined.includes('身代わり') ||
        joined.includes('ブロック') ||
        joined.includes('バトルを中止') ||
        joined.includes('攻撃を中止')
      ) {
        return 'block';
      }
      // 6. アタック宣言・バトル開始
      if (joined.includes('アタック')) return 'attack';
      // 7. デバフ・凍結・拘束
      if (
        joined.includes('パワー -') ||
        joined.includes('タテ不可') ||
        joined.includes('カラーコール不可') ||
        joined.includes('ヨコにし')
      ) {
        return 'debuff';
      }
      // 8. バフ・パワーアップ・タテ戻し
      if (
        joined.includes('パワー +') ||
        joined.includes('タテに') ||
        joined.includes('タテに戻')
      ) {
        return 'buff';
      }
      // 9. ステージ設置・イベント発動
      if (joined.includes('ステージ【') || joined.includes('イベント【')) {
        return 'stage';
      }
      // 10. その他スキル・効果発動
      if (joined.includes('発動') || joined.includes('効果')) {
        return 'effect';
      }
      // 11. ターン開始（自分 / 相手で出し分け）
      if (joined.includes('--- ターン')) {
        return visibleState.activePlayer === visibleState.viewer
          ? 'turnStart'
          : 'turnEnemy';
      }
      // 12. フェイズ移行・ターン終了
      if (joined.includes('フェイズへ') || joined.includes('ターンを終了')) {
        return 'phase';
      }
      // 13. マリガン引き直し
      if (joined.includes('引き直しました')) return 'shuffle';
      // 14. セットエリア配置
      if (joined.includes('セット')) return 'set';
      // 15. ライバー登場・プレイ
      if (joined.includes('プレイ') || joined.includes('場に出') || joined.includes('登場')) {
        return 'play';
      }
      // 16. ドロー・手札加入
      if (joined.includes('ドロー') || joined.includes('引き') || joined.includes('手札に加え')) {
        return 'draw';
      }
      return 'click';
    };

    const se = pickSe();
    if (se) soundManager.playSe(se);
  }, [visibleState]);

  // 最新の重要アクション（アタック・カラーコール・トリガー等）を中央バナー表示
  useEffect(() => {
    if (!visibleState || visibleState.logs.length === 0) return;
    const latest = visibleState.logs[visibleState.logs.length - 1]!;
    if (latest.id === lastLogIdRef.current) return;
    lastLogIdRef.current = latest.id;

    const interesting = visibleState.logs
      .slice(-3)
      .reverse()
      .find(
        (l) =>
          l.message.includes('アタック') ||
          l.message.includes('カラーコール') ||
          l.message.includes('SPコール') ||
          l.message.includes('【トリガー発動】') ||
          l.message.includes('ブロック') ||
          l.message.includes('身代わり') ||
          l.message.includes('撃破') ||
          l.message.includes('発動') ||
          l.message.includes('勝利！') ||
          l.message.includes('タテ不可') ||
          l.message.includes('すべての色を得') ||
          l.message.includes('全7色'),
      );
    if (interesting) {
      setActionBanner(interesting.message);
      if (actionBannerTimerRef.current !== null) {
        window.clearTimeout(actionBannerTimerRef.current);
      }
      actionBannerTimerRef.current = window.setTimeout(() => {
        actionBannerTimerRef.current = null;
        setActionBanner(null);
      }, 5000);
    }
  }, [visibleState]);

  // 公開カード通知 (両プレイヤーに表示)
  useEffect(() => {
    const rev = visibleState?.lastReveal;
    if (!rev || rev.id === lastRevealIdRef.current) return;
    lastRevealIdRef.current = rev.id;
    soundManager.playSe('reveal');
    setRevealPopup(rev);
    if (revealPopupTimerRef.current !== null) {
      window.clearTimeout(revealPopupTimerRef.current);
    }
    revealPopupTimerRef.current = window.setTimeout(() => {
      revealPopupTimerRef.current = null;
      setRevealPopup(null);
    }, 5000);
  }, [visibleState?.lastReveal]);

  const dispatchActions = (actions: GameAction[]) => {
    if (actions.length === 0) return;
    if (localGame) {
      let cur = localGame;
      for (const act of actions) {
        const res = applyAction(cur, act);
        if (!res.ok) {
          showError(res.error ?? '操作に失敗しました。');
          return;
        }
        cur = res.state;
      }
      setLocalGame(cur);
      setPendingPlay(null);
      setSelectedAttackerId(null);
      if (localConfig?.vsCpu) {
        setLocalViewer('p1');
      } else if (cur.pendingChoice) {
        setLocalViewer(cur.pendingChoice.playerId);
      } else if (cur.pendingBlock) {
        setLocalViewer(cur.pendingBlock.defenderPlayerId);
      } else if (cur.phase === 'mulligan') {
        if (!cur.players.p1.mulliganDone) setLocalViewer('p1');
        else if (!cur.players.p2.mulliganDone) setLocalViewer('p2');
      } else if (cur.phase !== 'gameover') {
        setLocalViewer(cur.activePlayer);
      }
      return;
    }

    for (const act of actions) {
      socketRef.current?.emit('game:action', act);
    }
  };

  const handlePhaseChipClick = (targetPhase: Phase) => {
    if (!visibleState || !isMyTurn || pendingPlay || pb || visibleState.pendingChoice) {
      return;
    }
    const cur = visibleState.phase;
    if (cur === targetPhase) return;

    const actions: GameAction[] = [];
    if (cur === 'main') {
      if (visibleState.turn === 1) {
        if (targetPhase === 'set') {
          actions.push({ type: 'NEXT_PHASE', playerId: viewerId });
        } else if (targetPhase === 'end') {
          actions.push(
            { type: 'NEXT_PHASE', playerId: viewerId },
            { type: 'SKIP_SET', playerId: viewerId },
          );
        }
      } else {
        if (targetPhase === 'action') {
          actions.push({ type: 'NEXT_PHASE', playerId: viewerId });
        } else if (targetPhase === 'set') {
          actions.push(
            { type: 'NEXT_PHASE', playerId: viewerId },
            { type: 'NEXT_PHASE', playerId: viewerId },
          );
        } else if (targetPhase === 'end') {
          actions.push(
            { type: 'NEXT_PHASE', playerId: viewerId },
            { type: 'NEXT_PHASE', playerId: viewerId },
            { type: 'SKIP_SET', playerId: viewerId },
          );
        }
      }
    } else if (cur === 'action') {
      if (targetPhase === 'set') {
        actions.push({ type: 'NEXT_PHASE', playerId: viewerId });
      } else if (targetPhase === 'end') {
        actions.push(
          { type: 'NEXT_PHASE', playerId: viewerId },
          { type: 'SKIP_SET', playerId: viewerId },
        );
      }
    } else if (cur === 'set') {
      if (targetPhase === 'end') {
        actions.push({ type: 'SKIP_SET', playerId: viewerId });
      }
    }

    if (actions.length > 0) {
      dispatchActions(actions);
    }
  };

  const canClickPhaseChip = (targetPhase: Phase): boolean => {
    if (!visibleState || !isMyTurn || pendingPlay || pb || visibleState.pendingChoice) {
      return false;
    }
    const cur = visibleState.phase;
    if (cur === 'main') {
      if (visibleState.turn === 1) {
        return targetPhase === 'set' || targetPhase === 'end';
      }
      return targetPhase === 'action' || targetPhase === 'set' || targetPhase === 'end';
    }
    if (cur === 'action') {
      return targetPhase === 'set' || targetPhase === 'end';
    }
    if (cur === 'set') {
      return targetPhase === 'end';
    }
    return false;
  };

  const getNextPhaseTarget = (): Phase | null => {
    if (!visibleState || !isMyTurn || pendingPlay || pb || visibleState.pendingChoice) {
      return null;
    }
    if (visibleState.phase === 'main') {
      return visibleState.turn === 1 ? 'set' : 'action';
    }
    if (visibleState.phase === 'action') return 'set';
    if (visibleState.phase === 'set') return 'end';
    return null;
  };

  const dispatchAction = (action: GameAction) => {
    if (localGame) {
      const res = applyAction(localGame, action);
      if (!res.ok) {
        showError(res.error ?? '操作に失敗しました。');
        return;
      }
      setLocalGame(res.state);
      setPendingPlay(null);
      setSelectedAttackerId(null);
      if (localConfig?.vsCpu) {
        setLocalViewer('p1');
      } else if (res.state.pendingChoice) {
        setLocalViewer(res.state.pendingChoice.playerId);
      } else if (res.state.pendingBlock) {
        setLocalViewer(res.state.pendingBlock.defenderPlayerId);
      } else if (res.state.phase === 'mulligan') {
        if (!res.state.players.p1.mulliganDone) setLocalViewer('p1');
        else if (!res.state.players.p2.mulliganDone) setLocalViewer('p2');
      } else if (res.state.phase !== 'gameover') {
        setLocalViewer(res.state.activePlayer);
      }
      return;
    }

    socketRef.current?.emit('game:action', action);
  };

  // CPU対戦モード時の自動行動トリガー（思考ディレイ＆フェイルセーフ付き）
  const isCpuThinking = Boolean(
    localGame && localConfig?.vsCpu && isCpuTurn(localGame, 'p2'),
  );

  useEffect(() => {
    if (!localGame || !localConfig?.vsCpu) return;
    if (!isCpuTurn(localGame, 'p2')) return;

    const timer = setTimeout(() => {
      const tracker = cpuTurnTrackerRef.current;
      if (
        tracker.turn !== localGame.turn ||
        tracker.active !== localGame.activePlayer
      ) {
        tracker.turn = localGame.turn;
        tracker.active = localGame.activePlayer;
        tracker.count = 0;
      }

      const cpuVisible = getVisibleState(localGame, 'p2');
      const action =
        tracker.count >= MAX_CPU_ACTIONS_PER_TURN
          ? getFallbackCpuAction(cpuVisible)
          : decideCpuAction(cpuVisible, localConfig.cpuPersonality);

      if (!action) return;

      let res = applyAction(localGame, action);
      if (!res.ok) {
        const fb = getFallbackCpuAction(cpuVisible);
        if (!fb) return;
        res = applyAction(localGame, fb);
        if (!res.ok) return;
      }

      tracker.count++;
      setLocalGame(res.state);
    }, 550);

    return () => clearTimeout(timer);
  }, [localGame, localConfig]);

  const handleJoinRoom = (
    roomId: string,
    name: string,
    deckId: string,
    customDeck?: CustomDeckData,
  ) => {
    socketRef.current?.emit('room:join', { roomId, name, deckId, customDeck });
  };

  const handleSelectDeck = (deckId: string, customDeck?: CustomDeckData) => {
    socketRef.current?.emit('room:selectDeck', { deckId, customDeck });
  };

  const handleToggleReady = () => {
    socketRef.current?.emit('room:ready');
  };

  const handleLeaveRoom = () => {
    socketRef.current?.emit('room:leave');
    setRoom(null);
    setYourPlayerId(null);
    setOnlineState(null);
  };

  const handleStartLocalTest = (
    p1DeckId: string,
    p2DeckId: string,
    p1Custom?: CustomDeckData,
    p2Custom?: CustomDeckData,
    vsCpu = false,
  ) => {
    const p2ChannelId = p2Custom ? p2Custom.channelId : getStarterDeck(p2DeckId).channel.id;
    const p2Cards = p2Custom ? p2Custom.cards : getStarterDeck(p2DeckId).cards;
    const resolvedPersonality = resolveCpuPersonality('auto', p2ChannelId, p2Cards);

    const g = createGameState({
      p1Name: vsCpu ? 'あなた' : 'Player 1',
      p2Name: vsCpu ? `CPU (${CPU_PERSONALITY_LABELS[resolvedPersonality]})` : 'Player 2',
      p1DeckId,
      p2DeckId,
      p1CustomDeck: p1Custom,
      p2CustomDeck: p2Custom,
      firstPlayer: 'p1',
    });
    cpuTurnTrackerRef.current = { turn: 0, active: 'p1', count: 0 };
    setLocalConfig({
      p1DeckId,
      p2DeckId,
      p1Custom,
      p2Custom,
      vsCpu,
      cpuPersonality: resolvedPersonality,
    });
    setLocalGame(g);
    setLocalViewer('p1');
    setPendingPlay(null);
    setSelectedAttackerId(null);
  };

  if (!visibleState) {
    return (
      <>
        {errorMsg && <div className="error-toast">{errorMsg}</div>}
        <HomeMenu
          connected={connected}
          room={room}
          yourPlayerId={yourPlayerId}
          customDecks={customDecks}
          cardDbVersion={cardDbVersion}
          onCardsUpdated={handleCardsUpdated}
          onSaveCustomDeck={handleSaveCustomDeck}
          onDeleteCustomDeck={handleDeleteCustomDeck}
          onJoinRoom={handleJoinRoom}
          onSelectDeck={handleSelectDeck}
          onToggleReady={handleToggleReady}
          onLeaveRoom={handleLeaveRoom}
          onStartLocalTest={handleStartLocalTest}
        />
      </>
    );
  }

  const viewerId = visibleState.viewer;
  const oppId = opponentOf(viewerId);
  const me = visibleState.players[viewerId];
  const opp = visibleState.players[oppId];
  const isMyTurn = visibleState.activePlayer === viewerId;
  const pb = visibleState.pendingBlock;

  const canActivateChannel =
    isMyTurn &&
    visibleState.phase === 'main' &&
    !me.channelUsedThisTurn &&
    canCardActivateMain(me.channel.id);

  const canActivateStage =
    isMyTurn &&
    visibleState.phase === 'main' &&
    Boolean(me.stage) &&
    !me.stageUsedThisTurn &&
    canCardActivateMain(me.stage?.cardId ?? '');

  // 起動メイン持ちライバーをレジストリから自動検出（このターン未使用のみ）
  const activatableLiverIds = new Set(
    isMyTurn && visibleState.phase === 'main' && !pendingPlay && !pb
      ? me.field
          .filter(
            (c) =>
              canCardActivateMain(c.cardId) &&
              !me.usedOncePerTurnIds.includes(c.instanceId),
          )
          .map((c) => c.instanceId)
      : [],
  );

  // コスト選択中の合計コスト値（レジストリ共通ロジックを使用）
  const selectedCostValue = (() => {
    if (!pendingPlay) return 0;
    let total = 0;
    for (const cid of pendingPlay.costCardIds) {
      const fCard = me.field.find((c) => c.instanceId === cid);
      if (fCard) {
        total += getFieldCardCostValue(
          pendingPlay.cardDef,
          getCardDef(fCard.cardId),
        );
      } else {
        total += 1;
      }
    }
    return total;
  })();

  const startPlayCard = (card: VisibleCardInstance, fromSet: boolean) => {
    if (!isMyTurn || visibleState.phase !== 'main' || !card.cardId || pb) return;
    const def = getCardDef(card.cardId);

    if (pendingPlay && !fromSet) {
      if (pendingPlay.cardInstanceId === card.instanceId) {
        setPendingPlay(null);
        return;
      }
      toggleCostCard(card.instanceId);
      return;
    }

    const scope = getPlayTargetScope(def.id);
    const hasTargetCandidate =
      (scope === 'my_field' && me.field.length > 0) ||
      (scope === 'opp_field' && opp.field.length > 0);

    if (def.level === 0) {
      if (hasTargetCandidate) {
        setPendingPlay({
          cardInstanceId: card.instanceId,
          cardDef: def,
          fromSet,
          costCardIds: [],
          targetScope: scope,
          step: 'target',
        });
        return;
      }
      dispatchAction({
        type: 'PLAY_CARD',
        playerId: viewerId,
        cardInstanceId: card.instanceId,
        costCardIds: [],
        fromSet,
      });
      return;
    }

    setPendingPlay({
      cardInstanceId: card.instanceId,
      cardDef: def,
      fromSet,
      costCardIds: [],
      targetScope: hasTargetCandidate ? scope : 'none',
      step: 'cost',
    });
  };

  const toggleCostCard = (instanceId: string) => {
    if (!pendingPlay) return;
    if (pendingPlay.cardInstanceId === instanceId) return;
    const exists = pendingPlay.costCardIds.includes(instanceId);
    if (exists) {
      setPendingPlay({
        ...pendingPlay,
        costCardIds: pendingPlay.costCardIds.filter((id) => id !== instanceId),
      });
    } else if (pendingPlay.costCardIds.length < pendingPlay.cardDef.level) {
      setPendingPlay({
        ...pendingPlay,
        costCardIds: [...pendingPlay.costCardIds, instanceId],
      });
    }
  };

  const confirmPlayCard = (chosenTargetId?: string) => {
    if (!pendingPlay) return;
    const costSet = new Set(pendingPlay.costCardIds);
    const remainingMyTargets = me.field.filter((c) => !costSet.has(c.instanceId));
    const remainingOppTargets = opp.field;

    // 対象選択が必要で、まだ target ステップに入っていない場合は対象選択モーダルへ
    if (
      !chosenTargetId &&
      pendingPlay.step === 'cost' &&
      ((pendingPlay.targetScope === 'my_field' && remainingMyTargets.length > 0) ||
        (pendingPlay.targetScope === 'opp_field' && remainingOppTargets.length > 0))
    ) {
      setPendingPlay({ ...pendingPlay, step: 'target' });
      return;
    }

    dispatchAction({
      type: 'PLAY_CARD',
      playerId: viewerId,
      cardInstanceId: pendingPlay.cardInstanceId,
      costCardIds: pendingPlay.costCardIds,
      fromSet: pendingPlay.fromSet,
      targetInstanceId: chosenTargetId,
    });
    setPendingPlay(null);
  };

  const handleMyFieldClick = (card: CardInstance) => {
    const def = getCardDef(card.cardId, card.artId);
    setPreviewCard(def);
    setPreviewInstance(card);

    if (pendingPlay && visibleState.phase === 'main' && pendingPlay.step === 'cost') {
      toggleCostCard(card.instanceId);
      return;
    }

    if (isMyTurn && visibleState.phase === 'action' && !pb) {
      if (card.orientation !== 'vertical') {
        if (isMobilePortrait) {
          setMobileInspect({ kind: 'my_field', card, def });
        } else {
          showError('ヨコ向き（行動済み）のライバーは行動できません。');
        }
        return;
      }
      setSelectedAttackerId((prev) =>
        prev === card.instanceId ? null : card.instanceId,
      );
      if (isMobilePortrait) {
        setMobileInspect({ kind: 'my_field', card, def });
      }
      return;
    }

    if (isMobilePortrait) {
      setMobileInspect({ kind: 'my_field', card, def });
    }
  };

  const handleOppFieldClick = (card: CardInstance) => {
    const def = getCardDef(card.cardId, card.artId);
    setPreviewCard(def);
    setPreviewInstance(card);
    if (isMyTurn && visibleState.phase === 'action' && selectedAttackerId && !pb) {
      setMobileInspect(null);
      dispatchAction({
        type: 'ATTACK',
        playerId: viewerId,
        attackerId: selectedAttackerId,
        targetId: card.instanceId,
      });
      return;
    }
    if (isMobilePortrait) {
      setMobileInspect({ kind: 'opp_field', card, def });
    }
  };

  const handleOppColorClick = (colorCardId: string) => {
    if (isMyTurn && visibleState.phase === 'action' && selectedAttackerId && !pb) {
      setMobileInspect(null);
      dispatchAction({
        type: 'COLOR_CALL',
        playerId: viewerId,
        callerId: selectedAttackerId,
        targetColorCardId: colorCardId,
      });
    }
  };

  const executeHandPlay = (card: VisibleCardInstance) => {
    if (!isMyTurn || pb) return;
    if (visibleState.phase === 'main') {
      startPlayCard(card, false);
    } else if (visibleState.phase === 'set') {
      dispatchAction({
        type: 'SET_CARD',
        playerId: viewerId,
        cardInstanceId: card.instanceId,
      });
    }
  };

  const handleHandClick = (card: VisibleCardInstance) => {
    const def = card.cardId ? getCardDef(card.cardId, card.artId) : null;
    if (def) {
      setPreviewCard(def);
      setPreviewInstance(null);
    }

    // コスト選択中はワンタップで即コスト切替（スマホでもスムーズ）
    if (pendingPlay && visibleState.phase === 'main' && !pb) {
      startPlayCard(card, false);
      return;
    }

    if (isMobilePortrait && def) {
      const isAlreadySelected =
        mobileInspect?.kind === 'hand' &&
        mobileInspect.card.instanceId === card.instanceId;
      if (isAlreadySelected && isMyTurn && !pb && (visibleState.phase === 'main' || visibleState.phase === 'set')) {
        setMobileInspect(null);
        executeHandPlay(card);
        return;
      }
      setMobileInspect({ kind: 'hand', card, def });
      return;
    }

    executeHandPlay(card);
  };

  const getCardStatusBadges = (card: CardInstance) => {
    const badges: { key: string; label: string; title: string; cls: string }[] = [];
    if (card.cantStandNextTurn) {
      badges.push({
        key: 'frz',
        label: 'タテ不可',
        title: '次のターン開始時にタテにならない',
        cls: 'frz',
      });
    }
    if (card.cantColorCallThisTurn) {
      badges.push({
        key: 'nocall',
        label: 'コール不可',
        title: 'このターン中カラーコールできない',
        cls: 'debuff',
      });
    }
    if (card.cantAttackThisTurn) {
      badges.push({
        key: 'noatk',
        label: '攻撃不可',
        title: 'このターン中アタックできない',
        cls: 'debuff',
      });
    }
    if (card.cantBlockThisTurn) {
      badges.push({
        key: 'noblk',
        label: 'BLK不可',
        title: 'このターン中ブロックできない',
        cls: 'debuff',
      });
    }
    if (card.allColorsThisTurn) {
      badges.push({
        key: 'allcol',
        label: '全色',
        title: 'このターン中すべての色を持つ',
        cls: 'rainbow',
      });
    }
    if (card.powerModifier > 0) {
      badges.push({
        key: 'pup',
        label: `+${card.powerModifier}`,
        title: `このターン中パワー +${card.powerModifier}`,
        cls: 'buff',
      });
    } else if (card.powerModifier < 0) {
      badges.push({
        key: 'pdown',
        label: `${card.powerModifier}`,
        title: `このターン中パワー ${card.powerModifier}`,
        cls: 'debuff',
      });
    }
    return badges;
  };

  const renderCardButton = (
    card: CardInstance,
    options: {
      selected?: boolean;
      costPicked?: boolean;
      targetable?: boolean;
      actionBadge?: string;
      onClick?: () => void;
    },
  ) => {
    const def = getCardDef(card.cardId, card.artId);
    const effPower = Math.max(0, (def.power ?? 0) + card.powerModifier);
    const statusBadges = getCardStatusBadges(card);
    const hasDebuff =
      card.cantColorCallThisTurn ||
      card.cantAttackThisTurn ||
      card.cantBlockThisTurn ||
      card.powerModifier < 0;
    return (
      <button
        key={card.instanceId}
        type="button"
        className={[
          'game-card has-art',
          card.orientation === 'horizontal' ? 'horizontal' : '',
          card.cantStandNextTurn ? 'status-frozen' : '',
          hasDebuff ? 'status-debuffed' : '',
          options.selected ? 'selected' : '',
          options.costPicked ? 'cost-picked' : '',
          options.targetable ? 'targetable' : '',
        ]
          .filter(Boolean)
          .join(' ')}
        style={{
          backgroundImage: `linear-gradient(to bottom, rgba(10,15,28,0) 0%, rgba(10,15,28,0) 66%, rgba(10,15,28,0.82) 100%), url(${def.imageUrl})`,
        }}
        onClick={() => {
          setPreviewCard(def);
          setPreviewInstance(card);
          options.onClick?.();
        }}
      >
        {options.actionBadge && (
          <span className="card-action-overlay">{options.actionBadge}</span>
        )}
        <div className="card-top">
          <span className="lv-badge">Lv.{def.level}</span>
          {def.power !== undefined && (
            <span
              className={[
                'power-badge',
                card.powerModifier > 0 ? 'power-up' : '',
                card.powerModifier < 0 ? 'power-down' : '',
              ]
                .filter(Boolean)
                .join(' ')}
            >
              P{effPower}
            </span>
          )}
        </div>
        <div className="card-badges-mid">
          {def.hasBlocker && !card.cantBlockThisTurn && (
            <span className="mini-tag blk" title="ブロッカー">
              BLK
            </span>
          )}
          {def.hasSpCall && (
            <span className="mini-tag sp" title="SPコール">
              SP
            </span>
          )}
          {statusBadges.map((b) => (
            <span key={b.key} className={`mini-tag ${b.cls}`} title={b.title}>
              {b.label}
            </span>
          ))}
          {card.underCards.length > 0 && (
            <span className="mini-tag under" title={`下に${card.underCards.length}枚`}>
              下:{card.underCards.length}
            </span>
          )}
        </div>
        <div className="card-bottom">
          <div className="card-name">{def.name}</div>
          <div
            style={{
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
            }}
          >
            <div className="color-dots">
              {def.colors.map((c) => (
                <span
                  key={c}
                  className="color-dot"
                  style={{ backgroundColor: COLOR_HEX[c] }}
                  title={COLOR_LABELS[c]}
                />
              ))}
            </div>
          </div>
        </div>
      </button>
    );
  };

  const readyBlockers =
    pb && pb.defenderPlayerId === viewerId
      ? me.field.filter(
          (c) =>
            c.orientation === 'vertical' &&
            !c.cantBlockThisTurn &&
            getCardDef(c.cardId).hasBlocker,
        )
      : [];

  const cancelGuardCards =
    pb && pb.defenderPlayerId === viewerId
      ? (() => {
          const tgt =
            pb.kind === 'attack' && pb.targetInstanceId
              ? me.field.find((c) => c.instanceId === pb.targetInstanceId)
              : undefined;
          return getCancelDefenseOptions(me, opp, pb.kind, tgt).map((opt) => ({
            card: opt.card,
            label: opt.label,
          }));
        })()
      : [];

  return (
    <div className="game-shell">
      {errorMsg && <div className="error-toast">{errorMsg}</div>}
      {actionBanner && (
        <div className="action-banner" role="status">
          <span className="action-banner-text">{actionBanner}</span>
          <button
            type="button"
            className="toast-close-btn"
            onClick={dismissActionBanner}
            aria-label="閉じる"
          >
            <IconClose size={14} />
          </button>
        </div>
      )}
      {turnCutin && (
        <div
          key={turnCutin.id}
          className={`turn-cutin turn-cutin-${turnCutin.variant}`}
          aria-hidden="true"
        >
          <div className="turn-cutin-strip">
            <div className="turn-cutin-label">{turnCutin.label}</div>
            {turnCutin.sub && <div className="turn-cutin-sub">{turnCutin.sub}</div>}
          </div>
        </div>
      )}
      {revealPopup && (
        <div
          className="reveal-toast"
          onClick={dismissRevealPopup}
          title="クリックで閉じる"
        >
          <div className="reveal-toast-header">
            <div className="reveal-toast-title">{revealPopup.title}</div>
            <button
              type="button"
              className="toast-close-btn is-light"
              onClick={(e) => {
                e.stopPropagation();
                dismissRevealPopup();
              }}
              aria-label="閉じる"
            >
              <IconClose size={14} />
            </button>
          </div>
          <div className="reveal-toast-cards">
            {revealPopup.cardIds.map((cid, idx) => {
              const def = getCardDef(cid);
              return (
                <div
                  key={`${cid}-${idx}`}
                  className="reveal-card-chip"
                  onClick={(e) => {
                    e.stopPropagation();
                    setPreviewCard(def);
                    setPreviewInstance(null);
                  }}
                >
                  <img src={def.imageUrl} alt={def.name} />
                  <span>
                    Lv.{def.level} {def.name}
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="mobile-top-bar">
        <div className="mobile-top-left">
          <span className={`mobile-turn-pill ${isMyTurn ? 'is-my-turn' : ''}`}>
            T{visibleState.turn} · {PHASE_LABELS[visibleState.phase]}
          </span>
          {localGame && !localConfig?.vsCpu && (
            <button
              type="button"
              className="mobile-top-btn"
              onClick={() => setLocalViewer(localViewer === 'p1' ? 'p2' : 'p1')}
            >
              {localViewer === 'p1' ? 'P1' : 'P2'}
            </button>
          )}
        </div>
        <div className="mobile-top-right">
          <SoundControl inline />
          <button
            type="button"
            className="mobile-top-btn"
            onClick={() => setMobileLogOpen(true)}
          >
            ログ
          </button>
          <button
            type="button"
            className="mobile-top-btn is-danger"
            onClick={() => {
              if (localGame) {
                setLocalGame(null);
              } else {
                dispatchAction({ type: 'CONCEDE', playerId: viewerId });
              }
            }}
          >
            {localGame ? 'ロビー' : '降参'}
          </button>
        </div>
      </div>

      <div className="board-main official-mat">
        {/* ==================== 相手エリア (公式プレイシート 180度対面配置) ==================== */}
        <div
          className={`player-zone mat-sheet opp-sheet ${
            visibleState.activePlayer === oppId ? 'active-turn' : ''
          }`}
        >
          <div className="official-sheet-grid opp-grid">
            {/* 相手ヘッダー（名前・裏向き手札：カラーラインの左側に配置） */}
            <div className="zone-header compact-header sheet-opp-header">
              <div className="player-meta">
                <strong>
                  {opp.name} {visibleState.firstPlayer === oppId ? '(先攻)' : '(後攻)'}
                </strong>
                <div className="opp-hand-mini" title={`相手の手札 ${opp.hand.length}枚`}>
                  {opp.hand.map((c) => (
                    <span key={c.instanceId} className="opp-hand-pip" />
                  ))}
                  <span className="opp-hand-cnt">手札 {opp.hand.length}</span>
                </div>
              </div>
              <span className="niji-goal-badge">
                相手NIJI AREA: {me.nijiArea.length}/7
              </span>
            </div>

            {/* 左端：LOG(上) / DECK(下) */}
            <div className="sheet-deck-col">
              <button
                type="button"
                className="sheet-pile log-pile"
                onClick={() => setLogModalOwner(oppId)}
                title="相手のログを見る"
              >
                <span className="zone-tag">LOG</span>
                {opp.log.length > 0 ? (
                  <img
                    src={
                      getCardDef(
                        opp.log[opp.log.length - 1]!.cardId,
                        opp.log[opp.log.length - 1]!.artId,
                      ).imageUrl
                    }
                    alt="log"
                    className="pile-img"
                  />
                ) : (
                  <span className="pile-empty">0</span>
                )}
                <span className="pile-count">{opp.log.length}</span>
              </button>
              <div className="sheet-pile deck-pile" title="相手の山札">
                <span className="zone-tag">DECK</span>
                <span className="pile-count-big">{opp.deckCount}</span>
              </div>
            </div>

            {/* 中央：NIJI AREA(上) -> STAGE / CHANNEL / SET(中) -> FIELD(下) */}
            <div className="sheet-center-col">
              {/* 相手のNIJI AREA (自分がカラーコール成功した色が R〜V スロットに埋まる) */}
              <div className="niji-7-bar">
                {SEVEN_COLORS.map((col) => {
                  const filled = me.nijiArea.some((cc) => cc.color === col);
                  return (
                    <div
                      key={`opp-niji-${col}`}
                      className={`niji-7-slot ${filled ? 'filled' : ''}`}
                      style={{
                        ['--slot-color' as string]: COLOR_HEX[col],
                      }}
                    >
                      <span className="niji-7-code">{COLOR_SHORT[col]}</span>
                      {filled && <span className="niji-7-check">★</span>}
                    </div>
                  );
                })}
              </div>

              {/* STAGE / CHANNEL / SET */}
              <div className="sheet-mid-row">
                <div className="sheet-aux-box">
                  {opp.stage ? (
                    renderCardButton(opp.stage, {
                      onClick: () => {
                        const sDef = getCardDef(opp.stage!.cardId, opp.stage!.artId);
                        setPreviewCard(sDef);
                        setPreviewInstance(opp.stage);
                        if (isMobilePortrait) {
                          setMobileInspect({ kind: 'info', def: sDef, instance: opp.stage });
                        }
                      },
                    })
                  ) : (
                    <div className="sheet-empty-card">STAGE AREA</div>
                  )}
                </div>

                <button
                  type="button"
                  className="channel-card-slot"
                  style={{
                    backgroundImage: `linear-gradient(to top, rgba(10,15,28,0.82) 0%, rgba(10,15,28,0) 42%, rgba(10,15,28,0) 100%), url(${opp.channel.imageUrl})`,
                  }}
                  onClick={() => {
                    setPreviewCard(opp.channel);
                    setPreviewInstance(null);
                    if (isMobilePortrait) {
                      setMobileInspect({ kind: 'info', def: opp.channel, instance: null });
                    }
                  }}
                >
                  <span className="channel-card-name">
                    {opp.channel.name}
                    {opp.channelUnderCount > 0 ? ` (下:${opp.channelUnderCount})` : ''}
                  </span>
                </button>

                <div className="sheet-aux-box">
                  <div className="sheet-empty-card">
                    SET AREA
                    {opp.setArea && <span className="sub-note">裏1枚</span>}
                  </div>
                </div>
              </div>

              {/* 相手のFIELD (5枠) */}
              <div className="field-5-grid">
                {Array.from({ length: 5 }).map((_, idx) => {
                  const card = opp.field[idx];
                  if (!card) {
                    return (
                      <div key={`opp-empty-${idx}`} className="field-slot-empty">
                        FIELD {idx + 1}
                      </div>
                    );
                  }
                  const canAtk = Boolean(
                    isMyTurn &&
                      visibleState.phase === 'action' &&
                      selectedAttackerId &&
                      !pb &&
                      card.orientation === 'horizontal',
                  );
                  return (
                    <div key={card.instanceId} className="field-slot-filled">
                      {renderCardButton(card, {
                        targetable: canAtk,
                        actionBadge: canAtk ? 'アタック' : undefined,
                        onClick: () => handleOppFieldClick(card),
                      })}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 右端：相手のCOLOR LINE (縦7枚・カラーコール対象) */}
            <div className="sheet-color-col">
              <div className="color-col-label">COLOR LINE</div>
              {opp.colorLine.map((cc) => {
                const targetable = Boolean(
                  isMyTurn && visibleState.phase === 'action' && selectedAttackerId && !pb,
                );
                return (
                  <button
                    key={cc.id}
                    type="button"
                    className={`color-line-vbtn ${targetable ? 'targetable' : ''}`}
                    style={
                      cc.faceUp && cc.color
                        ? { background: COLOR_HEX[cc.color], borderColor: '#fff' }
                        : undefined
                    }
                    onClick={() => handleOppColorClick(cc.id)}
                  >
                    <span>{cc.faceUp && cc.color ? COLOR_SHORT[cc.color] : '？'}</span>
                    {targetable && <span className="call-micro">CALL</span>}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* ==================== 中央フェイズバー ==================== */}
        <div className="center-bar-row">
        <div className="center-bar">
          <div>
            <div className="phase-steps">
              <strong style={{ marginRight: 6 }}>Turn {visibleState.turn}</strong>
              {PHASE_ORDER.map((ph) => {
                const isCurrent = visibleState.phase === ph;
                const clickable = canClickPhaseChip(ph);
                const isNext = getNextPhaseTarget() === ph;
                return (
                  <button
                    key={ph}
                    type="button"
                    disabled={!clickable}
                    className={[
                      'phase-chip',
                      isCurrent ? 'current' : '',
                      clickable ? 'clickable' : '',
                      isNext ? 'next-step' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    onClick={() => handlePhaseChipClick(ph)}
                    title={
                      clickable
                        ? ph === 'end'
                          ? 'クリックしてターン終了'
                          : `クリックして${PHASE_LABELS[ph]}フェイズへ`
                        : undefined
                    }
                  >
                    {PHASE_LABELS[ph]}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="center-controls">
            {localGame && !localConfig?.vsCpu && (
              <button
                type="button"
                className="btn-secondary"
                style={{ width: 'auto', padding: '7px 12px', fontSize: '0.8rem' }}
                onClick={() => setLocalViewer(localViewer === 'p1' ? 'p2' : 'p1')}
              >
                視点切替 ({localViewer === 'p1' ? 'P1' : 'P2'})
              </button>
            )}
            {isCpuThinking && (
              <span
                className="badge badge-wait"
                style={{ padding: '6px 12px', fontSize: '0.8rem' }}
              >
                CPU思考中...
              </span>
            )}

            {pendingPlay && pendingPlay.step === 'cost' && (() => {
              const costReady = selectedCostValue >= pendingPlay.cardDef.level;
              return (
                <>
                  <button
                    type="button"
                    className={`btn-phase ${costReady ? '' : 'is-cost-pending'}`}
                    disabled={!costReady}
                    onClick={() => confirmPlayCard()}
                  >
                    {!costReady
                      ? `コスト選択 (${selectedCostValue}/${pendingPlay.cardDef.level})`
                      : pendingPlay.targetScope !== 'none'
                        ? `次へ：対象を選ぶ (${selectedCostValue}/${pendingPlay.cardDef.level})`
                        : `プレイ確定 (${selectedCostValue}/${pendingPlay.cardDef.level})`}
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    onClick={() => setPendingPlay(null)}
                  >
                    キャンセル
                  </button>
                </>
              );
            })()}

            {(() => {
              const nextTarget = getNextPhaseTarget();
              if (!nextTarget) return null;
              return (
                <button
                  type="button"
                  className="btn-phase"
                  onClick={() => handlePhaseChipClick(nextTarget)}
                >
                  {nextTarget === 'end' ? 'ターン終了' : '次のフェイズへ'}
                </button>
              );
            })()}
          </div>
        </div>
        <SoundControl inline />
        </div>

        {/* ==================== 自分エリア (公式プレイシートそのままの配置) ==================== */}
        <div className={`player-zone mat-sheet my-sheet ${isMyTurn ? 'active-turn' : ''}`}>
          <div className="official-sheet-grid my-grid">
            {/* 左端：自分のCOLOR LINE (縦7枚) */}
            <div className="sheet-color-col">
              <div className="color-col-label">COLOR LINE</div>
              {me.colorLine.map((cc) => (
                <div
                  key={cc.id}
                  className="color-line-vbtn"
                  style={
                    cc.faceUp && cc.color
                      ? { background: COLOR_HEX[cc.color], borderColor: '#fff' }
                      : undefined
                  }
                >
                  {cc.faceUp && cc.color ? COLOR_SHORT[cc.color] : '？'}
                </div>
              ))}
            </div>

            {/* 中央：FIELD(上) -> SET / CHANNEL / STAGE(中) -> NIJI AREA(下) */}
            <div className="sheet-center-col">
              {/* 自分のFIELD (5枠) */}
              <div className="field-5-grid">
                {Array.from({ length: 5 }).map((_, idx) => {
                  const card = me.field[idx];
                  if (!card) {
                    return (
                      <div key={`my-empty-${idx}`} className="field-slot-empty">
                        FIELD {idx + 1}
                      </div>
                    );
                  }
                  const canActivateThisLiver = activatableLiverIds.has(card.instanceId);
                  return (
                    <div key={card.instanceId} className="field-slot-filled">
                      {renderCardButton(card, {
                        selected: selectedAttackerId === card.instanceId,
                        costPicked: Boolean(
                          pendingPlay?.costCardIds.includes(card.instanceId),
                        ),
                        onClick: () => handleMyFieldClick(card),
                      })}
                      {canActivateThisLiver && (
                        <button
                          type="button"
                          className="card-activate-btn liver-act"
                          title={getActivateMainLabel(
                            card.cardId,
                            `${getCardDef(card.cardId).name} 起動メイン`,
                          )}
                          onClick={(e) => {
                            e.stopPropagation();
                            dispatchAction({
                              type: 'ACTIVATE_LIVER',
                              playerId: viewerId,
                              instanceId: card.instanceId,
                            });
                          }}
                        >
                          起動
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* SET(左) / CHANNEL(中央) / STAGE(右) */}
              <div className="sheet-mid-row">
                <div className="sheet-aux-box">
                  {me.setArea && me.setArea.cardId ? (
                    <button
                      type="button"
                      className="sheet-set-filled"
                      style={{
                        backgroundImage: `linear-gradient(to top, rgba(10,15,28,0.82) 0%, rgba(10,15,28,0) 42%, rgba(10,15,28,0) 100%), url(${getCardDef(me.setArea.cardId, me.setArea.artId).imageUrl})`,
                      }}
                      onClick={() => {
                        const setDef = getCardDef(me.setArea!.cardId!, me.setArea!.artId);
                        setPreviewCard(setDef);
                        setPreviewInstance(null);
                        if (isMobilePortrait) {
                          const already =
                            mobileInspect?.kind === 'set' &&
                            mobileInspect.card.instanceId === me.setArea!.instanceId;
                          if (already && isMyTurn && visibleState.phase === 'main' && !pb) {
                            setMobileInspect(null);
                            startPlayCard(me.setArea!, true);
                          } else {
                            setMobileInspect({ kind: 'set', card: me.setArea!, def: setDef });
                          }
                          return;
                        }
                        startPlayCard(me.setArea!, true);
                      }}
                    >
                      <span className="sheet-set-filled-label">
                        <span>Lv.{getCardDef(me.setArea.cardId).level}</span>
                        <span>{getCardDef(me.setArea.cardId).name}</span>
                      </span>
                    </button>
                  ) : (
                    <div className="sheet-empty-card">SET AREA</div>
                  )}
                </div>

                <div className="channel-slot-wrap">
                  <button
                    type="button"
                    className="channel-card-slot"
                    style={{
                      backgroundImage: `linear-gradient(to top, rgba(10,15,28,0.82) 0%, rgba(10,15,28,0) 42%, rgba(10,15,28,0) 100%), url(${me.channel.imageUrl})`,
                    }}
                    onClick={() => {
                      setPreviewCard(me.channel);
                      setPreviewInstance(null);
                      if (isMobilePortrait) {
                        setMobileInspect({ kind: 'info', def: me.channel, instance: null });
                      }
                    }}
                  >
                    <span className="channel-card-name">
                      {me.channel.name}
                      {me.channelUnderCount > 0 ? ` (下:${me.channelUnderCount})` : ''}
                    </span>
                  </button>
                  {canActivateChannel && !pendingPlay && !pb && (
                    <button
                      type="button"
                      className="card-activate-btn channel-act"
                      title={getActivateMainLabel(me.channel.id, 'チャンネル起動メイン')}
                      onClick={(e) => {
                        e.stopPropagation();
                        dispatchAction({ type: 'ACTIVATE_CHANNEL', playerId: viewerId });
                      }}
                    >
                      起動
                    </button>
                  )}
                  {me.channelUsedThisTurn && canCardActivateMain(me.channel.id) && (
                    <span className="card-used-badge">使用済</span>
                  )}
                </div>

                <div className="sheet-aux-box">
                  {me.stage ? (
                    <>
                      {renderCardButton(me.stage, {
                        onClick: () => {
                          const sDef = getCardDef(me.stage!.cardId, me.stage!.artId);
                          setPreviewCard(sDef);
                          setPreviewInstance(me.stage);
                          if (isMobilePortrait) {
                            setMobileInspect({ kind: 'info', def: sDef, instance: me.stage });
                          }
                        },
                      })}
                      {canActivateStage && !pendingPlay && !pb && (
                        <button
                          type="button"
                          className="card-activate-btn stage-act"
                          title={getActivateMainLabel(me.stage.cardId, 'ステージ起動メイン')}
                          onClick={(e) => {
                            e.stopPropagation();
                            if (
                              getActivateTargetScope(me.stage!.cardId) === 'my_field' &&
                              me.field.length > 0
                            ) {
                              setPendingStageTarget({
                                stageDef: getCardDef(me.stage!.cardId),
                              });
                              return;
                            }
                            dispatchAction({ type: 'ACTIVATE_STAGE', playerId: viewerId });
                          }}
                        >
                          起動
                        </button>
                      )}
                      {me.stageUsedThisTurn && canCardActivateMain(me.stage.cardId) && (
                        <span className="card-used-badge">使用済</span>
                      )}
                    </>
                  ) : (
                    <div className="sheet-empty-card">STAGE AREA</div>
                  )}
                </div>
              </div>

              {/* 自分のNIJI AREA (相手がカラーコール成功した色が R〜V スロットに埋まる) */}
              <div className="niji-7-bar">
                {SEVEN_COLORS.map((col) => {
                  const filled = opp.nijiArea.some((cc) => cc.color === col);
                  return (
                    <div
                      key={`my-niji-${col}`}
                      className={`niji-7-slot ${filled ? 'filled' : ''}`}
                      style={{
                        ['--slot-color' as string]: COLOR_HEX[col],
                      }}
                    >
                      <span className="niji-7-code">{COLOR_SHORT[col]}</span>
                      {filled && <span className="niji-7-check">★</span>}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* 右端：DECK(上) / LOG(下) */}
            <div className="sheet-deck-col">
              <div className="sheet-pile deck-pile" title="自分の山札">
                <span className="zone-tag">DECK</span>
                <span className="pile-count-big">{me.deckCount}</span>
              </div>
              <button
                type="button"
                className="sheet-pile log-pile"
                onClick={() => setLogModalOwner(viewerId)}
                title="自分のログを見る"
              >
                <span className="zone-tag">LOG</span>
                {me.log.length > 0 ? (
                  <img
                    src={
                      getCardDef(
                        me.log[me.log.length - 1]!.cardId,
                        me.log[me.log.length - 1]!.artId,
                      ).imageUrl
                    }
                    alt="log"
                    className="pile-img"
                  />
                ) : (
                  <span className="pile-empty">0</span>
                )}
                <span className="pile-count">{me.log.length}</span>
              </button>
            </div>
            {/* 下段：ヘッダー＋手札（カラーラインの右側に配置） */}
            <div className="sheet-hand-area">
              <div className="zone-header compact-header">
                <div className="player-meta">
                  <strong>
                    {me.name} {visibleState.firstPlayer === viewerId ? '(先攻)' : '(後攻)'}
                  </strong>
                  <span className="stat-pill">手札 {me.hand.length}</span>
                </div>
                <span className="niji-goal-badge">
                  ▲ 自分NIJI AREA: {opp.nijiArea.length}/7
                </span>
              </div>

              {/* 自分の手札 */}
              <div className="hand-row">
                {me.hand.map((card) => {
                  if (!card.cardId) return null;
                  const def = getCardDef(card.cardId, card.artId);
                  const isPlaying = pendingPlay?.cardInstanceId === card.instanceId;
                  const isCost = Boolean(
                    pendingPlay?.costCardIds.includes(card.instanceId),
                  );
                  const isMobilePicked = Boolean(
                    isMobilePortrait &&
                      mobileInspect?.kind === 'hand' &&
                      mobileInspect.card.instanceId === card.instanceId,
                  );
                  return (
                    <button
                      key={card.instanceId}
                      type="button"
                      className={[
                        'game-card has-art',
                        isPlaying ? 'selected' : '',
                        isCost ? 'cost-picked' : '',
                        isMobilePicked ? 'mobile-picked' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                      style={{
                        backgroundImage: `linear-gradient(to bottom, rgba(10,15,28,0) 0%, rgba(10,15,28,0) 66%, rgba(10,15,28,0.82) 100%), url(${def.imageUrl})`,
                      }}
                      onClick={() => {
                        setPreviewCard(def);
                        setPreviewInstance(null);
                        handleHandClick(card);
                      }}
                    >
                      <div className="card-top">
                        <span className="lv-badge">Lv.{def.level}</span>
                        {def.power !== undefined ? (
                          <span className="power-badge">P{def.power}</span>
                        ) : (
                          <span className="type-badge">
                            {def.type === 'event' ? 'EVENT' : 'STAGE'}
                          </span>
                        )}
                      </div>
                      <div className="card-bottom">
                        <div className="card-name">{def.name}</div>
                        <div className="color-dots">
                          {def.colors.map((c) => (
                            <span
                              key={c}
                              className="color-dot"
                              style={{ backgroundColor: COLOR_HEX[c] }}
                              title={COLOR_LABELS[c]}
                            />
                          ))}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* ==================== 右サイドパネル ==================== */}
      <div className="side-panel">
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <strong style={{ fontSize: '0.9rem' }}>にじなな 対戦中</strong>
          <button
            type="button"
            className="btn-danger"
            onClick={() => {
              if (localGame) {
                setLocalGame(null);
              } else {
                dispatchAction({ type: 'CONCEDE', playerId: viewerId });
              }
            }}
          >
            {localGame ? 'ロビーへ' : '降参'}
          </button>
        </div>

        <div className="preview-box">
          {previewCard ? (
            <>
              <img
                src={previewCard.imageUrl}
                alt={previewCard.name}
                className="preview-img"
                title="クリックで拡大表示"
                onClick={() => setZoomedCard(previewCard)}
              />
              <h3>
                {previewCard.name}{' '}
                <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>
                  ({previewCard.id})
                </span>
              </h3>
              <div className="preview-meta">
                {previewCard.type.toUpperCase()} / Lv.{previewCard.level}
                {previewCard.power !== undefined
                  ? ` / P${previewCard.power}`
                  : ''}
                {previewCard.tags.length > 0
                  ? ` / ${previewCard.tags.join(' ')}`
                  : ''}
              </div>
              {previewInstance &&
                previewInstance.cardId === previewCard.id &&
                getCardStatusBadges(previewInstance).length > 0 && (
                  <div className="preview-status-list">
                    {getCardStatusBadges(previewInstance).map((b) => (
                      <span
                        key={b.key}
                        className={`mini-tag ${b.cls}`}
                        title={b.title}
                      >
                        {b.label}（{b.title}）
                      </span>
                    ))}
                  </div>
                )}
              <div className="preview-text">
                {previewCard.text || '(バニラカード)'}
              </div>
            </>
          ) : (
            <div style={{ color: '#64748b', fontSize: '0.84rem' }}>
              カードをクリックすると高画質カード画像と詳細効果が表示されます。
            </div>
          )}
        </div>

        {(() => {
          const playLogs = visibleState.logs.filter((e) => e.kind === 'play');
          const shownLogs = [...(logTab === 'plays' ? playLogs : visibleState.logs)].reverse();
          return (
            <div className="log-panel">
              <div className="log-tabs">
                <button
                  type="button"
                  className={`log-tab-btn ${logTab === 'all' ? 'active' : ''}`}
                  onClick={() => setLogTab('all')}
                >
                  すべて ({visibleState.logs.length})
                </button>
                <button
                  type="button"
                  className={`log-tab-btn ${logTab === 'plays' ? 'active' : ''}`}
                  onClick={() => setLogTab('plays')}
                >
                  プレイ履歴 ({playLogs.length})
                </button>
              </div>
              <div className="log-box">
                {shownLogs.length === 0 ? (
                  <div className="log-empty">
                    {logTab === 'plays'
                      ? 'まだプレイされたカードはありません。'
                      : 'ログはありません。'}
                  </div>
                ) : (
                  shownLogs.map((entry) => {
                    const cardDef = entry.cardId ? getCardDef(entry.cardId) : null;
                    const isPlay = entry.kind === 'play';
                    const isOpp = entry.playerId === oppId;
                    return (
                      <div
                        key={entry.id}
                        className={`log-item ${isPlay ? 'log-item-play' : ''} ${
                          isPlay && isOpp ? 'log-item-opp' : ''
                        } ${cardDef ? 'log-item-hoverable' : ''}`}
                        onClick={() => {
                          if (cardDef) {
                            setPreviewCard(cardDef);
                            setPreviewInstance(null);
                          }
                        }}
                      >
                        {isPlay && cardDef ? (
                          <div className="log-play-row">
                            <img
                              src={cardDef.imageUrl}
                              alt={cardDef.name}
                              className="log-card-thumb"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                setPreviewCard(cardDef);
                                setPreviewInstance(null);
                              }}
                            />
                            <div className="log-play-body">
                              <div className="log-play-head">
                                <span className="log-turn">[T{entry.turn}]</span>
                                <span
                                  className={`log-player-tag ${isOpp ? 'opp' : 'me'}`}
                                >
                                  {entry.playerId
                                    ? visibleState.players[entry.playerId].name
                                    : ''}
                                </span>
                                <span className="log-type-tag">
                                  {cardDef.type === 'liver'
                                    ? `Lv${cardDef.level}`
                                    : cardDef.type === 'event'
                                      ? `EV Lv${cardDef.level}`
                                      : `STG Lv${cardDef.level}`}
                                </span>
                              </div>
                              <div className="log-play-msg">{entry.message}</div>
                              {entry.costCardIds && entry.costCardIds.length > 0 && (
                                <div className="log-cost-chips">
                                  <span className="log-cost-label">コスト:</span>
                                  {entry.costCardIds.map((cid, idx) => {
                                    const cDef = getCardDef(cid);
                                    return (
                                      <span
                                        key={`${entry.id}-cost-${idx}`}
                                        className="log-cost-chip"
                                        onClick={(ev) => {
                                          ev.stopPropagation();
                                          setPreviewCard(cDef);
                                          setPreviewInstance(null);
                                        }}
                                      >
                                        {cDef.name}
                                      </span>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </div>
                        ) : (
                          <>
                            <span className="log-turn">[T{entry.turn}]</span>
                            {entry.message}
                          </>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          );
        })()}
      </div>

      {/* ==================== スマホ縦画面：カード詳細＆操作バー ==================== */}
      {isMobilePortrait && mobileInspect && !pendingPlay && (
        <div className="mobile-inspect-bar">
          <img
            src={mobileInspect.def.imageUrl}
            alt={mobileInspect.def.name}
            className="mobile-inspect-thumb"
            onClick={() => setZoomedCard(mobileInspect.def)}
          />
          <div className="mobile-inspect-body">
            <div className="mobile-inspect-head">
              <strong>{mobileInspect.def.name}</strong>
              <span className="mobile-inspect-meta">
                Lv.{mobileInspect.def.level}
                {mobileInspect.def.power !== undefined ? ` / P${mobileInspect.def.power}` : ''}
              </span>
            </div>
            <div className="mobile-inspect-text">
              {mobileInspect.def.text || '(バニラカード)'}
            </div>
            <div className="mobile-inspect-actions">
              {mobileInspect.kind === 'hand' &&
                isMyTurn &&
                !pb &&
                visibleState.phase === 'main' && (
                  <button
                    type="button"
                    className="mobile-act-btn is-primary"
                    onClick={() => {
                      const target = mobileInspect.card;
                      setMobileInspect(null);
                      startPlayCard(target, false);
                    }}
                  >
                    出す
                  </button>
                )}
              {mobileInspect.kind === 'hand' &&
                isMyTurn &&
                !pb &&
                visibleState.phase === 'set' && (
                  <button
                    type="button"
                    className="mobile-act-btn is-primary"
                    onClick={() => {
                      const target = mobileInspect.card;
                      setMobileInspect(null);
                      dispatchAction({
                        type: 'SET_CARD',
                        playerId: viewerId,
                        cardInstanceId: target.instanceId,
                      });
                    }}
                  >
                    セットする
                  </button>
                )}
              {mobileInspect.kind === 'set' &&
                isMyTurn &&
                !pb &&
                visibleState.phase === 'main' && (
                  <button
                    type="button"
                    className="mobile-act-btn is-primary"
                    onClick={() => {
                      const target = mobileInspect.card;
                      setMobileInspect(null);
                      startPlayCard(target, true);
                    }}
                  >
                    セットから出す
                  </button>
                )}
              {mobileInspect.kind === 'my_field' &&
                activatableLiverIds.has(mobileInspect.card.instanceId) && (
                  <button
                    type="button"
                    className="mobile-act-btn is-primary"
                    onClick={() => {
                      const id = mobileInspect.card.instanceId;
                      setMobileInspect(null);
                      dispatchAction({
                        type: 'ACTIVATE_LIVER',
                        playerId: viewerId,
                        instanceId: id,
                      });
                    }}
                  >
                    起動
                  </button>
                )}
              <button
                type="button"
                className="mobile-act-btn"
                onClick={() => setZoomedCard(mobileInspect.def)}
              >
                拡大
              </button>
              <button
                type="button"
                className="mobile-act-btn is-close"
                aria-label="閉じる"
                onClick={() => setMobileInspect(null)}
              >
                ✕
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== スマホ縦画面：ログドロワー ==================== */}
      {isMobilePortrait && mobileLogOpen && (() => {
        const playLogs = visibleState.logs.filter((e) => e.kind === 'play');
        const shownLogs = [...(logTab === 'plays' ? playLogs : visibleState.logs)].reverse();
        return (
          <div className="modal-backdrop" onClick={() => setMobileLogOpen(false)}>
            <div
              className="modal-card mobile-log-modal"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="mobile-log-header">
                <h3>対戦ログ</h3>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ width: 'auto', padding: '6px 12px' }}
                  onClick={() => setMobileLogOpen(false)}
                >
                  閉じる
                </button>
              </div>
              <div className="log-tabs">
                <button
                  type="button"
                  className={`log-tab-btn ${logTab === 'all' ? 'active' : ''}`}
                  onClick={() => setLogTab('all')}
                >
                  すべて ({visibleState.logs.length})
                </button>
                <button
                  type="button"
                  className={`log-tab-btn ${logTab === 'plays' ? 'active' : ''}`}
                  onClick={() => setLogTab('plays')}
                >
                  プレイ履歴 ({playLogs.length})
                </button>
              </div>
              <div className="log-box mobile-log-box">
                {shownLogs.length === 0 ? (
                  <div className="log-empty">ログはありません。</div>
                ) : (
                  shownLogs.map((entry) => {
                    const cardDef = entry.cardId ? getCardDef(entry.cardId) : null;
                    return (
                      <div
                        key={entry.id}
                        className={`log-item ${entry.kind === 'play' ? 'log-item-play' : ''}`}
                        onClick={() => {
                          if (cardDef) setZoomedCard(cardDef);
                        }}
                      >
                        <span className="log-turn">[T{entry.turn}]</span>
                        {entry.message}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        );
      })()}

      {/* ==================== 汎用選択モーダル (サーチ/順番戻し/手札トップ置き) ==================== */}
      {visibleState.pendingChoice &&
        visibleState.pendingChoice.playerId === viewerId && (
          <ChoiceModal
            choice={visibleState.pendingChoice}
            onHoverCard={(def) => setPreviewCard(def)}
            onResolve={(selectedIds) =>
              dispatchAction({
                type: 'RESOLVE_CHOICE',
                playerId: viewerId,
                selectedIds,
              })
            }
          />
        )}

      {/* ==================== 効果の対象ライバー選択モーダル ==================== */}
      {pendingPlay && pendingPlay.step === 'target' && (
        <div className="modal-backdrop">
          <div className="modal-card modal-card-wide">
            <h2>効果の対象を選択</h2>
            <p>
              <strong>【{pendingPlay.cardDef.name}】</strong> の効果対象を選択してください。
            </p>
            <div
              style={{
                display: 'flex',
                gap: 10,
                justifyContent: 'center',
                flexWrap: 'wrap',
                marginBottom: 18,
              }}
            >
              {(pendingPlay.targetScope === 'my_field'
                ? me.field.filter(
                    (c) => !pendingPlay.costCardIds.includes(c.instanceId),
                  )
                : opp.field
              ).map((targetCard) =>
                renderCardButton(targetCard, {
                  targetable: true,
                  actionBadge: '選ぶ',
                  onClick: () => confirmPlayCard(targetCard.instanceId),
                }),
              )}
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setPendingPlay(null)}
              >
                キャンセル
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== ステージ起動 対象ライバー選択モーダル ==================== */}
      {pendingStageTarget && (
        <div className="modal-backdrop">
          <div className="modal-card modal-card-wide">
            <h2>ステージ効果</h2>
            <p>パワーを+1000するライバーを選択してください。</p>
            <div
              style={{
                display: 'flex',
                gap: 10,
                justifyContent: 'center',
                flexWrap: 'wrap',
                marginBottom: 18,
              }}
            >
              {me.field.map((targetCard) =>
                renderCardButton(targetCard, {
                  targetable: true,
                  actionBadge: '+1000',
                  onClick: () => {
                    dispatchAction({
                      type: 'ACTIVATE_STAGE',
                      playerId: viewerId,
                      targetInstanceId: targetCard.instanceId,
                    });
                    setPendingStageTarget(null);
                  },
                }),
              )}
            </div>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setPendingStageTarget(null)}
            >
              キャンセル
            </button>
          </div>
        </div>
      )}

      {/* ==================== ブロッカー選択モーダル ==================== */}
      {pb && pb.defenderPlayerId === viewerId && (() => {
        const atkPlayer = visibleState.players[pb.attackerPlayerId];
        const atkCard = atkPlayer.field.find(
          (c) => c.instanceId === pb.attackerInstanceId,
        );
        const atkDef = atkCard ? getCardDef(atkCard.cardId, atkCard.artId) : null;
        const atkPower =
          atkCard && atkDef
            ? Math.max(0, (atkDef.power ?? 0) + atkCard.powerModifier)
            : 0;
        const atkColors = atkCard?.allColorsThisTurn
          ? [...SEVEN_COLORS]
          : (atkDef?.colors ?? []);

        const defTargetCard = pb.targetInstanceId
          ? me.field.find((c) => c.instanceId === pb.targetInstanceId)
          : null;
        const defTargetDef = defTargetCard
          ? getCardDef(defTargetCard.cardId, defTargetCard.artId)
          : null;
        const defTargetPower =
          defTargetCard && defTargetDef
            ? Math.max(0, (defTargetDef.power ?? 0) + defTargetCard.powerModifier)
            : 0;

        const defColorCard = pb.targetColorCardId
          ? me.colorLine.find((c) => c.id === pb.targetColorCardId)
          : null;

        const faceUpCount = me.colorLine.filter((c) => c.faceUp).length;
        const faceDownCount = me.colorLine.length - faceUpCount;
        const myTriggerColors = me.channel.triggerColors ?? [];

        // カラーコール時、そのまま通すと確実に獲得されるか判定
        const willGuaranteedCapture =
          pb.kind === 'color_call' &&
          Boolean(defColorCard) &&
          (Boolean(atkCard?.allColorsThisTurn) ||
            Boolean(atkDef?.hasSpCall) ||
            (Boolean(defColorCard?.faceUp) &&
              Boolean(defColorCard?.color) &&
              atkColors.includes(defColorCard!.color!)));

        const renderColorPills = (
          colors: readonly (typeof SEVEN_COLORS)[number][],
          isAllColors?: boolean,
        ) => {
          if (isAllColors) {
            return (
              <div className="block-color-pills">
                <span className="block-color-pill is-rainbow">全7色</span>
              </div>
            );
          }
          if (colors.length === 0) {
            return (
              <div className="block-color-pills">
                <span className="block-color-pill is-none">色なし</span>
              </div>
            );
          }
          return (
            <div className="block-color-pills">
              {colors.map((c) => (
                <span
                  key={c}
                  className="block-color-pill"
                  style={{ background: COLOR_HEX[c] }}
                >
                  {COLOR_LABELS[c]}
                </span>
              ))}
            </div>
          );
        };

        return (
          <div className="modal-backdrop">
            <div className="modal-card modal-card-wide block-modal-card">
              <h2>
                {pb.kind === 'attack'
                  ? 'ブロック選択（アタック）'
                  : 'ブロック選択（カラーコール）'}
              </h2>

              <div className="block-summary">
                <div className="block-side">
                  <div className="block-label">仕掛けたライバー</div>
                  {atkCard && atkDef && (
                    <>
                      <div className="block-card-title">
                        <strong>{atkDef.name}</strong>{' '}
                        <span className="block-power-tag">P{atkPower}</span>
                        {atkDef.hasSpCall && (
                          <span className="block-sp-tag">SPコール</span>
                        )}
                      </div>
                      {renderColorPills(atkDef.colors, atkCard.allColorsThisTurn)}
                    </>
                  )}
                </div>

                <div className="block-arrow">
                  ➔
                </div>

                <div className="block-side">
                  <div className="block-label">狙われている対象</div>
                  {pb.kind === 'attack' && defTargetCard && defTargetDef ? (
                    <>
                      <div className="block-card-title">
                        <strong>{defTargetDef.name}</strong>{' '}
                        <span className="block-power-tag">P{defTargetPower}</span>
                      </div>
                      {renderColorPills(
                        defTargetDef.colors,
                        defTargetCard.allColorsThisTurn,
                      )}
                    </>
                  ) : (
                    <>
                      <div className="block-card-title">
                        <strong>自分のカラーカード</strong>
                      </div>
                      <div className="block-color-pills">
                        {defColorCard?.faceUp && defColorCard.color ? (
                          <span
                            className="block-color-pill"
                            style={{ background: COLOR_HEX[defColorCard.color] }}
                          >
                            {COLOR_LABELS[defColorCard.color]}（表）
                          </span>
                        ) : (
                          <span className="block-color-pill is-facedown">
                            ？ 裏向き
                          </span>
                        )}
                      </div>
                      {willGuaranteedCapture && (
                        <div className="block-danger-note">
                          通すと確実に獲得されます
                        </div>
                      )}
                    </>
                  )}
                </div>
              </div>

              {/* 自分の場のカラーカード状況＆相手のにじエリア進行度 */}
              <div className="block-board-status">
                <div className="block-status-header">
                  <span className="block-status-title">
                    自分のカラーライン（残り {me.colorLine.length}/7：表 {faceUpCount}・裏{' '}
                    {faceDownCount}）
                  </span>
                  <span className="block-status-sub">
                    相手のにじエリア：<strong>{atkPlayer.nijiArea.length}/7</strong>
                    {atkPlayer.nijiArea.length >= 6 && (
                      <span className="block-reach-badge">リーチ!</span>
                    )}
                  </span>
                </div>

                <div className="block-color-line-grid">
                  {me.colorLine.map((cc, idx) => {
                    const isTargeted = pb.targetColorCardId === cc.id;
                    const matchesAttacker =
                      cc.faceUp &&
                      Boolean(cc.color) &&
                      (Boolean(atkCard?.allColorsThisTurn) ||
                        atkColors.includes(cc.color!));
                    return (
                      <div
                        key={cc.id}
                        className={[
                          'block-color-chip',
                          cc.faceUp ? 'is-faceup' : 'is-facedown',
                          isTargeted ? 'is-targeted' : '',
                          matchesAttacker ? 'is-match' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        style={
                          cc.faceUp && cc.color
                            ? { background: COLOR_HEX[cc.color] }
                            : undefined
                        }
                        title={
                          cc.faceUp && cc.color
                            ? `${idx + 1}枚目: ${COLOR_LABELS[cc.color]}（表向き）${matchesAttacker ? ' / 相手ライバーの所持色と一致' : ''}`
                            : `${idx + 1}枚目: 裏向き`
                        }
                      >
                        <span className="block-chip-main">
                          {cc.faceUp && cc.color ? COLOR_LABELS[cc.color] : `？ #${idx + 1}`}
                        </span>
                        {isTargeted && (
                          <span className="block-chip-badge is-target">狙われ中</span>
                        )}
                        {!isTargeted && matchesAttacker && (
                          <span className="block-chip-badge is-warn">色一致</span>
                        )}
                      </div>
                    );
                  })}
                </div>

                {myTriggerColors.length > 0 && (
                  <div className="block-trigger-hint">
                    <span>自分のトリガー指定色：</span>
                    {myTriggerColors.map((c) => (
                      <span
                        key={c}
                        className="block-color-pill is-mini"
                        style={{ background: COLOR_HEX[c] }}
                      >
                        {COLOR_LABELS[c]}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <p style={{ marginTop: 10, marginBottom: 10 }}>
                ブロックするカードを選択するか、「ブロックしない」を押してください。
              </p>

              <div className="block-candidates-row">
                {readyBlockers.map((blk) => {
                  const blkDef = getCardDef(blk.cardId, blk.artId);
                  const blkPower = Math.max(
                    0,
                    (blkDef.power ?? 0) + blk.powerModifier,
                  );
                  const outcomeLabel =
                    blkPower > atkPower
                      ? '勝利'
                      : blkPower === atkPower
                        ? '相打ち'
                        : '敗北';
                  const outcomeClass =
                    blkPower > atkPower
                      ? 'is-win'
                      : blkPower === atkPower
                        ? 'is-draw'
                        : 'is-lose';
                  return (
                    <div key={blk.instanceId} className="block-candidate-wrap">
                      {renderCardButton(blk, {
                        targetable: true,
                        actionBadge: 'ブロック',
                        onClick: () =>
                          dispatchAction({
                            type: 'RESPOND_BLOCK',
                            playerId: viewerId,
                            blockerInstanceId: blk.instanceId,
                          }),
                      })}
                      <div className="block-candidate-meta">
                        <span className={`block-outcome-pill ${outcomeClass}`}>
                          P{blkPower} ({outcomeLabel})
                        </span>
                        <div className="block-candidate-colors">
                          {blk.allColorsThisTurn ? (
                            <span className="block-color-dot is-rainbow" title="全7色">
                              全
                            </span>
                          ) : (
                            blkDef.colors.map((c) => (
                              <span
                                key={c}
                                className="block-color-dot"
                                style={{ background: COLOR_HEX[c] }}
                                title={COLOR_LABELS[c]}
                              >
                                {COLOR_SHORT[c]}
                              </span>
                            ))
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
                {cancelGuardCards.map(({ card: gc, label }) => {
                  const gcDef = getCardDef(gc.cardId, gc.artId);
                  return (
                    <div key={gc.instanceId} className="block-candidate-wrap">
                      {renderCardButton(gc, {
                        targetable: true,
                        actionBadge: label,
                        onClick: () =>
                          dispatchAction({
                            type: 'RESPOND_BLOCK',
                            playerId: viewerId,
                            blockerInstanceId: null,
                            cancelWithCardId: gc.instanceId,
                          }),
                      })}
                      <div className="block-candidate-meta">
                        <span className="block-outcome-pill is-cancel">攻撃中止</span>
                        <div className="block-candidate-colors">
                          {gcDef.colors.map((c) => (
                            <span
                              key={c}
                              className="block-color-dot"
                              style={{ background: COLOR_HEX[c] }}
                              title={COLOR_LABELS[c]}
                            >
                              {COLOR_SHORT[c]}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                className="btn-secondary"
                onClick={() =>
                  dispatchAction({
                    type: 'RESPOND_BLOCK',
                    playerId: viewerId,
                    blockerInstanceId: null,
                  })
                }
              >
                ブロックしない（そのまま通す）
              </button>
            </div>
          </div>
        );
      })()}

      {/* ==================== ログ（捨て札）閲覧モーダル ==================== */}
      {logModalOwner && (
        <div className="modal-backdrop" onClick={() => setLogModalOwner(null)}>
          <div
            className="modal-card modal-card-wide"
            style={{ maxHeight: '86vh', overflowY: 'auto' }}
            onClick={(e) => e.stopPropagation()}
          >
            <h2>
              {visibleState.players[logModalOwner].name} のログ（
              {visibleState.players[logModalOwner].log.length}枚）
            </h2>
            {visibleState.players[logModalOwner].log.length === 0 ? (
              <p>ログにカードはありません。</p>
            ) : (
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 8,
                  justifyContent: 'center',
                  marginBottom: 16,
                }}
              >
                {[...visibleState.players[logModalOwner].log]
                  .reverse()
                  .map((c) =>
                    renderCardButton(c, {
                      onClick: () => {
                        const def = getCardDef(c.cardId, c.artId);
                        setPreviewCard(def);
                        setZoomedCard(def);
                      },
                    }),
                  )}
              </div>
            )}
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setLogModalOwner(null)}
            >
              閉じる
            </button>
          </div>
        </div>
      )}

      {/* ==================== マリガンモーダル ==================== */}
      {visibleState.phase === 'mulligan' && !me.mulliganDone && (
        <div className="modal-backdrop">
          <div className="modal-card modal-card-wide">
            <h2 className="modal-heading-with-tag">
              初期手札確認
              <span
                className={`turn-order-tag ${
                  visibleState.firstPlayer === viewerId ? 'first' : 'second'
                }`}
              >
                {visibleState.firstPlayer === viewerId ? '先攻' : '後攻'}
              </span>
            </h2>
            <p>手札をキープするか、引き直しを選択してください。</p>
            <div className="modal-card-grid">
              {me.hand.map((c) => {
                if (!c.cardId) return null;
                const def = getCardDef(c.cardId, c.artId);
                return (
                  <button
                    key={c.instanceId}
                    type="button"
                    className="game-card has-art modal-preview-card"
                    style={{
                      backgroundImage: `linear-gradient(to bottom, rgba(10,15,28,0) 0%, rgba(10,15,28,0) 66%, rgba(10,15,28,0.82) 100%), url(${def.imageUrl})`,
                    }}
                    onClick={() => {
                      setPreviewCard(def);
                      setPreviewInstance(null);
                      setZoomedCard(def);
                    }}
                    title="クリックで拡大表示"
                  >
                    <div className="card-top">
                      <span className="lv-badge">Lv.{def.level}</span>
                      {def.power !== undefined && (
                        <span className="power-badge">P{def.power}</span>
                      )}
                    </div>
                    <div className="card-name">{def.name}</div>
                  </button>
                );
              })}
            </div>
            <div className="modal-actions">
              <button
                type="button"
                className="btn-primary"
                onClick={() =>
                  dispatchAction({
                    type: 'MULLIGAN',
                    playerId: viewerId,
                    redraw: false,
                  })
                }
              >
                このままキープ
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() =>
                  dispatchAction({
                    type: 'MULLIGAN',
                    playerId: viewerId,
                    redraw: true,
                  })
                }
              >
                全戻しして引き直す
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== 勝敗オーバーレイ ==================== */}
      {visibleState.phase === 'gameover' && (
        <div className="modal-backdrop">
          <div className="modal-card">
            <div className="rainbow-bar" />
            <h2>
              {visibleState.winner === viewerId ? 'VICTORY' : 'DEFEAT'}
            </h2>
            <p>{visibleState.winReason}</p>
            <div className="modal-actions">
              <button
                type="button"
                className="btn-primary"
                onClick={() => {
                  if (localGame && localConfig) {
                    handleStartLocalTest(
                      localConfig.p1DeckId,
                      localConfig.p2DeckId,
                      localConfig.p1Custom,
                      localConfig.p2Custom,
                      localConfig.vsCpu,
                    );
                  } else {
                    socketRef.current?.emit('room:rematch');
                  }
                }}
              >
                もう1戦する（再戦）
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  if (localGame) {
                    setLocalGame(null);
                  } else {
                    handleLeaveRoom();
                  }
                }}
              >
                ロビーへ戻る
              </button>
            </div>
          </div>
        </div>
      )}
      {/* ==================== プレビューカード拡大モーダル ==================== */}
      {zoomedCard && (
        <div
          className="card-zoom-backdrop"
          onClick={() => setZoomedCard(null)}
          role="dialog"
          aria-modal="true"
          aria-label={zoomedCard.name}
        >
          <div className="card-zoom-dialog" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              className="card-zoom-close"
              onClick={() => setZoomedCard(null)}
              aria-label="閉じる"
            >
              <IconClose size={18} />
            </button>
            <img
              src={zoomedCard.fullImageUrl ?? zoomedCard.imageUrl}
              alt={zoomedCard.name}
              className={`card-zoom-img ${
                zoomedCard.type === 'channel' ? 'is-channel' : ''
              }`}
              onClick={() => setZoomedCard(null)}
              title="クリックで閉じる"
            />
            <div className="card-zoom-caption">
              <strong>{zoomedCard.name}</strong>
              <span>({zoomedCard.id})</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

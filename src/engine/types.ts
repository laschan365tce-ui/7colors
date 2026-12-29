import type { CardAbility, CardDeckRules, EffectAction } from './cardAbilities.ts';

export type SevenColor =
  | 'red'
  | 'orange'
  | 'yellow'
  | 'green'
  | 'blue'
  | 'indigo'
  | 'purple';

export const SEVEN_COLORS: readonly SevenColor[] = [
  'red',
  'orange',
  'yellow',
  'green',
  'blue',
  'indigo',
  'purple',
] as const;

export const COLOR_LABELS: Record<SevenColor, string> = {
  red: 'R 赤',
  orange: 'O 橙',
  yellow: 'Y 黄',
  green: 'G 緑',
  blue: 'B 青',
  indigo: 'I 藍',
  purple: 'V 紫',
};

export const COLOR_SHORT: Record<SevenColor, string> = {
  red: 'R',
  orange: 'O',
  yellow: 'Y',
  green: 'G',
  blue: 'B',
  indigo: 'I',
  purple: 'V',
};

export const CODE_TO_COLOR: Record<string, SevenColor> = {
  R: 'red',
  O: 'orange',
  Y: 'yellow',
  G: 'green',
  B: 'blue',
  I: 'indigo',
  V: 'purple',
};

export const COLOR_HEX: Record<SevenColor, string> = {
  red: '#ef4444',
  orange: '#f97316',
  yellow: '#eab308',
  green: '#22c55e',
  blue: '#38bdf8',
  indigo: '#4f46e5',
  purple: '#a855f7',
};

export type CardClass = 'sol' | 'luna' | 'comet' | 'stella';

export const CLASS_LABELS: Record<CardClass, string> = {
  sol: 'ソル (太陽)',
  luna: 'ルナ (月)',
  comet: 'コメット (彗星)',
  stella: 'ステラ (星)',
};

export function getCardClasses(
  card: Pick<CardDefinition, 'cardClass' | 'cardClasses'>,
): CardClass[] {
  return card.cardClasses && card.cardClasses.length > 0
    ? card.cardClasses
    : [card.cardClass];
}

export function formatCardClasses(
  card: Pick<CardDefinition, 'cardClass' | 'cardClasses'>,
): string {
  return getCardClasses(card)
    .map((c) => CLASS_LABELS[c])
    .join('・');
}

export function isCardCompatibleWithChannel(
  card: Pick<CardDefinition, 'cardClass' | 'cardClasses'>,
  channel: Pick<CardDefinition, 'cardClass' | 'cardClasses'>,
): boolean {
  const allowed = getCardClasses(channel);
  return getCardClasses(card).some((c) => allowed.includes(c));
}

export function isIrisOneCard(card: Pick<CardDefinition, 'rarity'>): boolean {
  return card.rarity.toUpperCase().startsWith('IO');
}

export function getCardMaxCopies(card: Pick<CardDefinition, 'rarity'>): number {
  return isIrisOneCard(card) ? 1 : 4;
}

export type CardType = 'channel' | 'liver' | 'event' | 'stage';

export type Orientation = 'vertical' | 'horizontal';

export type PlayerId = 'p1' | 'p2';

export type Phase =
  | 'mulligan'
  | 'start'
  | 'main'
  | 'action'
  | 'set'
  | 'end'
  | 'gameover';

export const PHASE_LABELS: Record<Phase, string> = {
  mulligan: 'マリガン',
  start: 'スタート',
  main: 'メイン',
  action: 'アクション',
  set: 'セット',
  end: 'エンド',
  gameover: '決着',
};

export interface CardVariant {
  managementNo: string; // e.g. "NJ-SD01-001S"
  rarity: string; // e.g. "CH★", "SDR★★"
  illustrator: string | null;
  product: string;
  isDefault: boolean;
}

export interface CardDefinition {
  id: string; // e.g. "NJ-SD01-001"
  artId?: string; // 選択中の管理番号 (未指定時は id と同じ)
  setCode?: string; // e.g. "SD01", "BP01", "CUSTOM"
  product?: string;
  name: string;
  rarity: string;
  type: CardType;
  cardClass: CardClass;
  cardClasses?: CardClass[];
  level: number; // コストとして手札/場からログに送る枚数
  power?: number; // ライバーのみ
  colors: SevenColor[]; // カラーコール時に一致判定される色
  triggerColors: SevenColor[]; // CHANNELのトリガー指定色
  tags: string[]; // #JK, #ゲーマー 等
  text: string;
  flavorText?: string;
  imageUrl: string;
  fullImageUrl?: string;
  illustrator?: string | null;
  variants?: CardVariant[];
  deckRules?: CardDeckRules;
  abilities?: CardAbility[];
  source?: 'official' | 'custom';
  updatedAt?: string;
  hasBlocker?: boolean;
  hasSpCall?: boolean;
  isLimitedSameTag?: boolean;
}

export interface CardInstance {
  instanceId: string;
  cardId: string;
  artId?: string;
  owner: PlayerId;
  orientation: Orientation;
  powerModifier: number;
  playedTurn: number;
  cantStandNextTurn: boolean;
  cantColorCallThisTurn: boolean;
  cantAttackThisTurn: boolean;
  cantBlockThisTurn: boolean;
  allColorsThisTurn: boolean;
  underCards: CardInstance[];
}

export interface ColorCard {
  id: string;
  color: SevenColor;
  faceUp: boolean;
}

export interface PendingBlock {
  kind: 'attack' | 'color_call';
  attackerPlayerId: PlayerId;
  attackerInstanceId: string;
  targetInstanceId?: string; // attack時
  targetColorCardId?: string; // color_call時
  defenderPlayerId: PlayerId;
}

export interface PlayerState {
  id: PlayerId;
  name: string;
  deckId: string;
  channel: CardDefinition;
  channelUnderCards: CardInstance[];
  channelUsedThisTurn: boolean;
  stageUsedThisTurn: boolean;
  usedOncePerTurnIds: string[];
  deck: CardInstance[];
  hand: CardInstance[];
  field: CardInstance[]; // 最大5枚
  stage: CardInstance | null; // 最大1枚
  setArea: CardInstance | null; // 最大1枚 (裏向き)
  log: CardInstance[]; // 捨て札 (トラッシュ)
  colorLine: ColorCard[]; // 初期7枚・相手のターゲット
  nijiArea: ColorCard[]; // 奪ったカラーカード・7枚揃えると勝利
  mulliganDone: boolean;
}

export interface GameLogEntry {
  id: number;
  turn: number;
  message: string;
  kind?: 'play' | 'activate' | 'action' | 'system';
  playerId?: PlayerId;
  cardId?: string;
  costCardIds?: string[];
}

export interface RevealNotice {
  id: number;
  title: string;
  cardIds: string[];
}

export type PendingChoiceContinuation =
  | {
      type: 'search_top_to_hand';
      label: string;
      returnTo: 'top' | 'bottom';
      revealPicked: boolean;
      thenPutHandToTop?: boolean;
    }
  | {
      type: 'order_to_deck';
      label: string;
      position: 'top' | 'bottom' | 'top_or_bottom';
      thenPutHandToTop?: boolean;
      thenTriggerOnPlayInstanceId?: string;
      thenSummonLogLizeLv4?: boolean;
    }
  | {
      type: 'put_hand_to_top';
      label: string;
    }
  | {
      type: 'discard_hand_for_effect';
      label: string;
      effectKind:
        | 'stand_and_boost_2000'
        | 'stand_only'
        | 'search_top3_same_tag'
        | 'reload_point_stage'
        | 'reo_ch_reveal_color'
        | 'fushimi_gaku_discard'
        | 'akari_substitute'
        | 'taihai_bounce'
        | 'magic_prep_order3';
      sourceInstanceId: string;
    }
  | {
      type: 'sacrifice_field_for_effect';
      label: string;
      effectKind: 'bounce_opp_lv1' | 'kill_opp_lv2_rest' | 'oseki_ch_end_swap';
      targetInstanceId?: string;
    }
  | {
      type: 'optional_zone_pick';
      label: string;
      sourceZone: 'log' | 'hand' | 'top3' | 'hand_or_set' | 'deck';
      actionKind:
        | 'summon_vertical'
        | 'summon_horizontal'
        | 'cast_event_to_bottom'
        | 'return_event_to_bottom_draw1'
        | 'return_to_bottom'
        | 'tsukiyo_pick_debiru'
        | 'put_to_set'
        | 'yashiro_pick_hand'
        | 'yashiro_pick_log';
      returnRemainingTo?: 'bottom' | 'top' | 'top_or_bottom';
      onConfirmReturnCallerId?: string; // #特異性Lv2 入れ替え時、手札に戻す自身ID
    }
  | {
      type: 'confirm_optional';
      label: string;
      effectKind:
        | 'tokui_lv2_swap'
        | 'fushimi_gaku_revive'
        | 'encore_stage'
        | 'hayase_cc_stand'
        | 'hayase_stand_summon'
        | 'princess_majesty';
      sourceInstanceId: string;
    }
  | {
      type: 'pick_field_effect';
      label: string;
      effectKind:
        | 'stand_one'
        | 'grant_all_colors'
        | 'boost_other_on_play'
        | 'boost_5000'
        | 'kenmochi_ch_pick_helper'
        | 'kenmochi_ch_pick_target'
        | 'kagami_ch_end_stand';
      helperInstanceId?: string;
    }
  | {
      type: 'pick_opp_field_effect';
      label: string;
      effectKind:
        | 'cant_color_call'
        | 'send_to_log'
        | 'cant_stand'
        | 'rest'
        | 'rest_and_cant_stand'
        | 'cant_block'
        | 'power_down_3000'
        | 'power_down_4000'
        | 'power_down_10000_kill'
        | 'send_to_set'
        | 'bounce_to_hand'
        | 'kowai_hanashi'
        | 'cant_attack_and_cc';
      thenSummonExAlbio?: boolean;
      thenReturnLogLv2?: boolean;
    }
  | {
      type: 'declarative_pick';
      label: string;
      action: EffectAction;
      sourceZone?: 'field' | 'hand' | 'log' | 'deck';
      topCards?: CardInstance[];
    };

export interface PendingChoice {
  id: string;
  playerId: PlayerId;
  title: string;
  description: string;
  kind:
    | 'pick_from_cards'
    | 'pick_multiple'
    | 'order_cards'
    | 'pick_from_hand'
    | 'confirm';
  cards: CardInstance[];
  eligibleIds?: string[];
  canSkip?: boolean;
  maxSelect?: number;
  minSelect?: number;
  continuation: PendingChoiceContinuation;
}

export interface GameState {
  turn: number;
  firstPlayer: PlayerId;
  activePlayer: PlayerId;
  phase: Phase;
  players: Record<PlayerId, PlayerState>;
  pendingBlock: PendingBlock | null;
  pendingChoice: PendingChoice | null;
  pendingChoiceQueue: PendingChoice[];
  lastReveal: RevealNotice | null;
  winner: PlayerId | null;
  winReason: string | null;
  logs: GameLogEntry[];
  nextLogId: number;
}

// クライアント向けに秘匿情報をマスクした状態
export interface VisibleCardInstance {
  instanceId: string;
  cardId: string | null; // 裏向き・相手手札の場合は null
  artId?: string;
  owner: PlayerId;
  orientation: Orientation;
  powerModifier: number;
  playedTurn: number;
  cantStandNextTurn: boolean;
  cantColorCallThisTurn: boolean;
  underCardsCount: number;
}

export interface VisibleColorCard {
  id: string;
  color: SevenColor | null; // 裏向きの場合 null
  faceUp: boolean;
}

export interface VisiblePlayerState {
  id: PlayerId;
  name: string;
  deckId: string;
  channel: CardDefinition;
  channelUnderCount: number;
  channelUsedThisTurn: boolean;
  stageUsedThisTurn: boolean;
  usedOncePerTurnIds: string[];
  deckCount: number;
  hand: VisibleCardInstance[];
  field: CardInstance[];
  stage: CardInstance | null;
  setArea: VisibleCardInstance | null;
  log: CardInstance[];
  colorLine: VisibleColorCard[];
  nijiArea: ColorCard[];
  mulliganDone: boolean;
}

export interface VisibleGameState {
  turn: number;
  firstPlayer: PlayerId;
  activePlayer: PlayerId;
  phase: Phase;
  viewer: PlayerId;
  players: Record<PlayerId, VisiblePlayerState>;
  pendingBlock: PendingBlock | null;
  pendingChoice: PendingChoice | null;
  lastReveal: RevealNotice | null;
  winner: PlayerId | null;
  winReason: string | null;
  logs: GameLogEntry[];
}

export type GameAction =
  | { type: 'MULLIGAN'; playerId: PlayerId; redraw: boolean }
  | {
      type: 'PLAY_CARD';
      playerId: PlayerId;
      cardInstanceId: string;
      costCardIds: string[];
      fromSet?: boolean;
      targetInstanceId?: string;
    }
  | { type: 'ACTIVATE_CHANNEL'; playerId: PlayerId; targetInstanceId?: string }
  | {
      type: 'ACTIVATE_STAGE';
      playerId: PlayerId;
      targetInstanceId?: string;
      costHandId?: string;
    }
  | {
      type: 'ACTIVATE_LIVER';
      playerId: PlayerId;
      instanceId: string;
      targetInstanceId?: string;
    }
  | { type: 'NEXT_PHASE'; playerId: PlayerId }
  | {
      type: 'ATTACK';
      playerId: PlayerId;
      attackerId: string;
      targetId: string;
    }
  | {
      type: 'COLOR_CALL';
      playerId: PlayerId;
      callerId: string;
      targetColorCardId: string;
    }
  | {
      type: 'RESPOND_BLOCK';
      playerId: PlayerId;
      blockerInstanceId: string | null; // null = ブロックしない
      cancelWithCardId?: string; // ヨコのバトル中止カード / 鷹宮リオン身代わりカード
    }
  | {
      type: 'RESOLVE_CHOICE';
      playerId: PlayerId;
      selectedIds: string[];
    }
  | { type: 'SET_CARD'; playerId: PlayerId; cardInstanceId: string }
  | { type: 'SKIP_SET'; playerId: PlayerId }
  | { type: 'CONCEDE'; playerId: PlayerId };

export interface StarterDeckInfo {
  id: string;
  name: string;
  subtitle: string;
  cardClass: CardClass;
  channel: CardDefinition;
  cards: { cardId: string; count: number }[];
}

export interface RoomSummary {
  roomId: string;
  players: {
    id: PlayerId;
    name: string;
    deckId: string;
    ready: boolean;
    connected: boolean;
  }[];
  started: boolean;
}

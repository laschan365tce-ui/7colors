import type {
  CardDefinition,
  CardInstance,
  ColorCard,
  GameState,
  PendingChoice,
  PlayerId,
  PlayerState,
  VisibleGameState,
} from '../types.ts';

export type TargetScope = 'none' | 'my_field' | 'opp_field';

export type CpuPersonalityType = 'aggro' | 'midrange' | 'control';

export interface AiEvalContext {
  state: VisibleGameState;
  playerId: PlayerId;
  personality: CpuPersonalityType;
  actionKind: 'play' | 'activate_channel' | 'activate_stage' | 'activate_liver';
  cardDef: CardDefinition;
  targetInstanceId?: string;
}

export interface EffectContext {
  state: GameState;
  addLog: (message: string) => void;
  setReveal: (title: string, cardIds: string[]) => void;
  setPendingChoice: (choice: PendingChoice) => void;
  drawCards: (playerId: PlayerId, count: number) => number;
  millTopCard: (playerId: PlayerId) => CardInstance | null;
  revealOneColorCard: (
    targetPlayerId: PlayerId,
    specificId?: string,
  ) => { colorCard: ColorCard; wasFaceDown: boolean } | null;
  revealTop3SameLevel: (playerId: PlayerId) => boolean;
  revealTop3CheckLv3: (playerId: PlayerId) => {
    count: number;
    allLv3: boolean;
    hasNonLv3: boolean;
  };
  getDeckLevel: (card: CardInstance) => number;
  standCard: (playerId: PlayerId, card: CardInstance) => void;
  sendOwnFieldCardToLogByEffect: (ownerId: PlayerId, card: CardInstance) => void;
  searchTop3ToHand: (
    me: PlayerState,
    predicate: (def: CardDefinition) => boolean,
    label: string,
  ) => void;
  applyEventEffect: (
    me: PlayerState,
    opp: PlayerState,
    def: CardDefinition,
    targetInstanceId?: string,
  ) => void;
  applyLiverOnPlay: (
    me: PlayerState,
    opp: PlayerState,
    card: CardInstance,
    def: CardDefinition,
    targetInstanceId?: string,
  ) => void;
  getEffectivePower: (
    player: PlayerState,
    instance: CardInstance,
    isOpponentTurn?: boolean,
  ) => number;
  allColorCardsFaceUp: (player: PlayerState) => boolean;
  checkDeckOut: (depletedPlayerId: PlayerId) => boolean;
  resetInstanceForLog: (card: CardInstance) => void;
  hasSharedTag: (a: CardDefinition, b: CardDefinition) => boolean;
  shuffleDeck: (playerId: PlayerId) => void;
  spCallHiddenColor: (me: PlayerState, card: CardInstance) => void;
  lookTop3ToSet: (me: PlayerState, label: string) => void;
  placeCardInSetArea: (player: PlayerState, card: CardInstance) => void;
}

export interface CardEffectHandler {
  /** プレイ時に対象ライバー選択モーダルを出すか */
  playTargetScope?: TargetScope;
  /** メインフェイズに起動メインボタンを出すか */
  hasActivateMain?: boolean;
  /** 起動メインボタンのラベル */
  activateLabel?: string;
  /** 起動メイン発動時に対象選択モーダルを出すか */
  activateTargetScope?: TargetScope;
  /** フィールドのこのカードをコストとして使う際のコスト価値（通常1） */
  costValueFor?: (playingDef: CardDefinition, selfDef: CardDefinition) => number;
  /** CPU用のカード固有期待値ボーナス（デフォルト 0） */
  evaluateAiBonus?: (ctx: AiEvalContext) => number;

  onPlay?: (
    ctx: EffectContext,
    me: PlayerState,
    opp: PlayerState,
    card: CardInstance,
    def: CardDefinition,
    targetInstanceId?: string,
  ) => void;

  onEvent?: (
    ctx: EffectContext,
    me: PlayerState,
    opp: PlayerState,
    def: CardDefinition,
    targetInstanceId?: string,
  ) => void;

  onTrigger?: (
    ctx: EffectContext,
    owner: PlayerState,
    opp: PlayerState,
    revealedCard: ColorCard,
  ) => void;

  onStand?: (
    ctx: EffectContext,
    owner: PlayerState,
    opp: PlayerState,
    card: CardInstance,
  ) => void;

  onColorCall?: (
    ctx: EffectContext,
    me: PlayerState,
    opp: PlayerState,
    caller: CardInstance,
    callerDef: CardDefinition,
  ) => void;

  onBattleWin?: (
    ctx: EffectContext,
    me: PlayerState,
    opp: PlayerState,
    attacker: CardInstance,
    attackerDef: CardDefinition,
  ) => void;

  /** true を返すと、敗北ライバーを通常のログ送りにせずこの効果で処理したことを示す */
  onBattleLose?: (
    ctx: EffectContext,
    loserPlayer: PlayerState,
    opp: PlayerState,
    loserCard: CardInstance,
    loserDef: CardDefinition,
    isOppTurn: boolean,
    hostCard?: CardInstance,
  ) => boolean;

  onTurnEnd?: (
    ctx: EffectContext,
    owner: PlayerState,
    opp: PlayerState,
    card: CardInstance,
  ) => void;

  /** null = 成功 / string = エラーメッセージ */
  onActivateChannel?: (
    ctx: EffectContext,
    me: PlayerState,
    opp: PlayerState,
    targetInstanceId?: string,
  ) => string | null;

  onActivateStage?: (
    ctx: EffectContext,
    me: PlayerState,
    opp: PlayerState,
    targetInstanceId?: string,
    costHandId?: string,
  ) => string | null;

  onActivateLiver?: (
    ctx: EffectContext,
    me: PlayerState,
    opp: PlayerState,
    liver: CardInstance,
    targetInstanceId?: string,
  ) => string | null;
}

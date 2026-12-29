import type { CpuPersonalityType } from './effects/types.ts';
import { opponentOf } from './gameEngine.ts';
import { getCardDef } from './starterCards.ts';
import type {
  CardDefinition,
  CardInstance,
  GameAction,
  PendingChoice,
  PlayerId,
  VisibleCardInstance,
  VisibleGameState,
  VisiblePlayerState,
} from './types.ts';

export interface ChannelActionEvalContext {
  state: VisibleGameState;
  cpuId: PlayerId;
  me: VisiblePlayerState;
  opp: VisiblePlayerState;
  action: GameAction;
  cardDef?: CardDefinition;
}

export interface ChannelCostRetentionContext {
  state: VisibleGameState;
  cpuId: PlayerId;
  me: VisiblePlayerState;
  opp: VisiblePlayerState;
  card: { instanceId: string; cardId: string; fromField: boolean; orientation?: string };
  cardDef: CardDefinition;
  playingDef: CardDefinition;
}

export interface ChannelChoiceContext {
  state: VisibleGameState;
  cpuId: PlayerId;
  me: VisiblePlayerState;
  opp: VisiblePlayerState;
  choice: PendingChoice;
}

export interface ChannelSetBonusContext {
  state: VisibleGameState;
  cpuId: PlayerId;
  me: VisiblePlayerState;
  opp: VisiblePlayerState;
  card: VisibleCardInstance;
  cardDef: CardDefinition;
}

export interface ChannelAiStrategy {
  /** このチャンネルに最も相性の良いデフォルト思考タイプ */
  defaultPersonality: CpuPersonalityType;
  /** マリガン時：true ならキープ、false なら引き直し、undefined なら共通判定へ */
  evaluateMulligan?: (me: VisiblePlayerState) => boolean | undefined;
  /** 動的ウェイト補正（例：加賀美ハヤトの相手カラー公開強化） */
  adjustWeights?: (
    me: VisiblePlayerState,
    opp: VisiblePlayerState,
    weights: { revealOppColor: number; winBattle: number },
  ) => void;
  /** メインフェイズの各アクション候補へのスコア補正（目安 -200 〜 +150） */
  evaluateMainBonus?: (ctx: ChannelActionEvalContext) => number;
  /** コスト選定時の温存スコア補正（負でコストに落としやすく、正で温存） */
  evaluateCostRetention?: (ctx: ChannelCostRetentionContext) => number;
  /** アクションフェイズの行動順・優先度補正（目安 -60 〜 +100） */
  evaluateActionBonus?: (ctx: ChannelActionEvalContext) => number;
  /** ブロック応答時のスコア補正（ブロック候補ごとの追加評価） */
  evaluateBlockBonus?: (
    state: VisibleGameState,
    cpuId: PlayerId,
    blocker: CardInstance,
  ) => number;
  /** セットフェイズのカード別スコア補正 */
  evaluateSetBonus?: (ctx: ChannelSetBonusContext) => number;
  /** pendingChoice のチャンネル専用判断（null なら共通処理にフォールバック） */
  resolveChoice?: (ctx: ChannelChoiceContext) => string[] | null;
}

const TOKUI_LV2_SWAP_IDS = new Set(['NJ-BP01-097', 'NJ-BP01-103', 'NJ-BP01-107']);

function isOppAllFaceUp(opp: VisiblePlayerState): boolean {
  return opp.colorLine.length > 0 && opp.colorLine.every((c) => c.faceUp);
}

function hasLogCardByName(me: VisiblePlayerState, name: string): boolean {
  return me.log.some((c) => getCardDef(c.cardId).name === name);
}

function estimateDeckLv3Ratio(me: VisiblePlayerState): number {
  // 公開情報（手札・場・ログ・セット）からLv3（舞元Lv5含む）の割合を推定
  const known: CardDefinition[] = [];
  for (const h of me.hand) if (h.cardId) known.push(getCardDef(h.cardId));
  for (const f of me.field) known.push(getCardDef(f.cardId));
  for (const l of me.log) known.push(getCardDef(l.cardId));
  if (me.setArea?.cardId) known.push(getCardDef(me.setArea.cardId));
  if (known.length === 0) return 0.7;
  const lv3Count = known.filter(
    (d) => d.level === 3 || d.id === 'NJ-BP01-048',
  ).length;
  // 事前分布とブレンドして極端な0/1を避ける
  return (lv3Count + 6) / (known.length + 10);
}

export const CHANNEL_AI_STRATEGIES: Record<string, ChannelAiStrategy> = {
  // =========================================================================
  // 1. 月ノ美兎 (NJ-SD01-001 / #JK バトル制圧軸)
  // =========================================================================
  'NJ-SD01-001': {
    defaultPersonality: 'midrange',
    evaluateMainBonus({ me, action, cardDef }) {
      if (action.type === 'PLAY_CARD' && cardDef) {
        if (cardDef.id === 'NJ-SD01-016' && !me.stage) return 40; // NEVER GLOW UP
        if (cardDef.type === 'liver' && cardDef.tags.includes('#JK')) {
          const jkCount = me.field.filter((c) =>
            getCardDef(c.cardId).tags.includes('#JK'),
          ).length;
          if (jkCount < 3) return 25;
        }
      }
      return 0;
    },
    evaluateActionBonus({ me, opp, action }) {
      if (action.type !== 'ATTACK') return 0;
      const attacker = me.field.find((c) => c.instanceId === action.attackerId);
      const target = opp.field.find((c) => c.instanceId === action.targetId);
      if (!attacker || !target) return 0;
      const atkDef = getCardDef(attacker.cardId);
      const tgtDef = getCardDef(target.cardId);
      const atkP = (atkDef.power ?? 0) + attacker.powerModifier;
      const tgtP = (tgtDef.power ?? 0) + target.powerModifier;
      if (atkP <= tgtP) return 0;

      let bonus = 0;
      // チャンネル未発動＆相手裏カラーありならバトル勝利を優先してカラーをめくる
      if (!me.channelUsedThisTurn && opp.colorLine.some((c) => !c.faceUp)) {
        bonus += 60;
      }
      // 樋口楓 Lv2 (バトル勝利時SPコール)
      if (atkDef.id === 'NJ-SD01-011') bonus += 75;
      // 月ノ美兎 Lv2 (バトル勝利時Lv0 #JK蘇生)
      if (atkDef.id === 'NJ-SD01-009') bonus += 35;
      return bonus;
    },
  },

  // =========================================================================
  // 2. 剣持刀也 (NJ-BP01-001 / #弾丸 バトル連鎖＆パワー合算軸)
  // =========================================================================
  'NJ-BP01-001': {
    defaultPersonality: 'midrange',
    evaluateMainBonus({ me, opp, action, cardDef }) {
      if (action.type === 'ACTIVATE_CHANNEL') {
        // パワー加算で相手ヨコライバーを倒せる見込みがあるときだけ起動（自カラー公開リスクを抑える）
        const kenmochi = me.field.find(
          (c) =>
            c.orientation === 'vertical' &&
            getCardDef(c.cardId).name === '剣持刀也',
        );
        const helper = me.field.find(
          (c) =>
            c.orientation === 'vertical' &&
            getCardDef(c.cardId).name !== '剣持刀也' &&
            getCardDef(c.cardId).tags.includes('#弾丸'),
        );
        const oppRested = opp.field.filter((c) => c.orientation === 'horizontal');
        if (!kenmochi || !helper || oppRested.length === 0) return -140;
        const baseP = (getCardDef(kenmochi.cardId).power ?? 0) + kenmochi.powerModifier;
        const addP = (getCardDef(helper.cardId).power ?? 0) + helper.powerModifier;
        const canNowBeat = oppRested.some((t) => {
          const tp = (getCardDef(t.cardId).power ?? 0) + t.powerModifier;
          return baseP <= tp && baseP + addP > tp;
        });
        return canNowBeat ? 65 : -120;
      }
      if (action.type === 'PLAY_CARD' && cardDef) {
        if (cardDef.id === 'NJ-BP01-030' && !me.stage) return 75; // 4発の弾丸
        if (cardDef.id === 'NJ-BP01-009') {
          // むぎ・ガク・リリがログに揃っていれば全色
          if (
            hasLogCardByName(me, '家長むぎ') &&
            hasLogCardByName(me, '伏見ガク') &&
            hasLogCardByName(me, '夕陽リリ')
          ) {
            return 70;
          }
        }
      }
      return 0;
    },
    evaluateCostRetention({ me, card, cardDef }) {
      if (card.fromField) return 0;
      // 剣持Lv2の条件3種・伏見ガク蘇生先の剣持はログにまだ無ければコストに落としやすい
      if (
        (cardDef.name === '家長むぎ' ||
          cardDef.name === '伏見ガク' ||
          cardDef.name === '夕陽リリ') &&
        !hasLogCardByName(me, cardDef.name)
      ) {
        return -30;
      }
      if (
        cardDef.name === '剣持刀也' &&
        cardDef.level >= 2 &&
        cardDef.level <= 4 &&
        !hasLogCardByName(me, '剣持刀也')
      ) {
        return -20;
      }
      return 0;
    },
    evaluateActionBonus({ me, opp, action }) {
      if (action.type !== 'ATTACK') return 0;
      const attacker = me.field.find((c) => c.instanceId === action.attackerId);
      const target = opp.field.find((c) => c.instanceId === action.targetId);
      if (!attacker || !target) return 0;
      const atkDef = getCardDef(attacker.cardId);
      const atkP = (atkDef.power ?? 0) + attacker.powerModifier;
      const tgtP = (getCardDef(target.cardId).power ?? 0) + target.powerModifier;
      if (atkP <= tgtP || !atkDef.tags.includes('#弾丸')) return 0;

      let bonus = 0;
      if (me.stage?.cardId === 'NJ-BP01-030' && !me.stageUsedThisTurn) {
        bonus += 85; // 4発の弾丸でSPコール誘発
      }
      if (atkDef.id === 'NJ-BP01-008') bonus += 50; // 剣持Lv1 勝利時他#弾丸タテ
      if (
        me.field.some(
          (c) => c.instanceId !== attacker.instanceId && c.cardId === 'NJ-BP01-023',
        )
      ) {
        bonus += 45; // 夕陽リリ 相手カラー表
      }
      return bonus;
    },
  },

  // =========================================================================
  // 3. でびでび・でびる (NJ-BP01-002 / #ふわふわ・#お嬢様 妨害＆遅延軸)
  // =========================================================================
  'NJ-BP01-002': {
    defaultPersonality: 'control',
    evaluateMainBonus({ me, action, cardDef }) {
      if (action.type === 'PLAY_CARD' && cardDef) {
        if (cardDef.id === 'NJ-BP01-029' && !me.stage) return 50; // あくまのす
        if (cardDef.id === 'NJ-BP01-028') {
          return me.log.length >= 20 ? 80 : -120; // 月夜にかかる魔法
        }
        if (cardDef.id === 'NJ-BP01-019') return 35; // でびるLv3
      }
      return 0;
    },
    evaluateCostRetention({ me, card, cardDef }) {
      if (card.fromField && cardDef.name === 'でびでび・でびる' && card.orientation === 'horizontal') {
        const restingDebiruCount = me.field.filter(
          (c) =>
            c.orientation === 'horizontal' &&
            getCardDef(c.cardId).name === 'でびでび・でびる',
        ).length;
        // チャンネル中止用のヨコでびるが最後の1体なら絶対コストにしない
        if (restingDebiruCount <= 1) return 200;
      }
      return 0;
    },
    evaluateActionBonus({ me, action }) {
      if (action.type !== 'COLOR_CALL' && action.type !== 'ATTACK') return 0;
      const actorId = action.type === 'COLOR_CALL' ? action.callerId : action.attackerId;
      const actor = me.field.find((c) => c.instanceId === actorId);
      if (!actor) return 0;
      const def = getCardDef(actor.cardId);
      if (def.name !== 'でびでび・でびる') return 0;
      // まだヨコのでびるが場にいないなら、積極的にヨコにして相手ターンのカラーコール中止を構える
      const hasRestingDebiru = me.field.some(
        (c) =>
          c.orientation === 'horizontal' &&
          getCardDef(c.cardId).name === 'でびでび・でびる',
      );
      if (!hasRestingDebiru) {
        return def.id === 'NJ-BP01-019' ? 65 : 45;
      }
      return 0;
    },
  },

  // =========================================================================
  // 4. 葛葉 (NJ-SD02-001 / #家族・#ゲーマー ログ20枚軸)
  // =========================================================================
  'NJ-SD02-001': {
    defaultPersonality: 'control',
    evaluateMainBonus({ me, action, cardDef }) {
      if (action.type === 'ACTIVATE_CHANNEL') {
        if (me.deckCount <= 10) return -150;
        return me.log.length < 20 ? 70 : -40;
      }
      if (action.type === 'ACTIVATE_STAGE' && me.stage?.cardId === 'NJ-SD02-016') {
        return me.deckCount <= 8 ? -120 : 80; // 吸血鬼の夜
      }
      if (action.type === 'PLAY_CARD' && cardDef) {
        if (cardDef.id === 'NJ-SD02-016' && !me.stage) return 70; // 吸血鬼の夜
        if (cardDef.id === 'NJ-SD02-013') {
          return me.log.length >= 20 ? 85 : -15; // 葛葉Lv3
        }
      }
      return 0;
    },
    evaluateCostRetention({ me, card, cardDef }) {
      if (card.fromField) return 0;
      // 蘇生先の葛葉がログにまだなければ1枚落としやすくする
      if (
        cardDef.name === '葛葉' &&
        cardDef.level <= 4 &&
        !hasLogCardByName(me, '葛葉')
      ) {
        return -25;
      }
      return 0;
    },
  },

  // =========================================================================
  // 5. イブラヒム (NJ-BP01-031 / #勝負師 Lv3統一ギャンブル軸)
  // =========================================================================
  'NJ-BP01-031': {
    defaultPersonality: 'midrange',
    evaluateMulligan(me) {
      const hasStageOrLow = me.hand.some((h) => {
        if (!h.cardId) return false;
        const d = getCardDef(h.cardId);
        return d.id === 'NJ-BP01-060' || (d.type === 'liver' && d.level <= 1);
      });
      return hasStageOrLow;
    },
    evaluateMainBonus({ me, action, cardDef }) {
      if (action.type === 'ACTIVATE_CHANNEL') {
        // 手札に熱き勝負師たちがあればノーコスト設置を最優先
        const hasStageInHand = me.hand.some((h) => h.cardId === 'NJ-BP01-060');
        return hasStageInHand && !me.stage ? 150 : -100;
      }
      if (action.type === 'PLAY_CARD' && cardDef) {
        // 熱き勝負師たちはチャンネル起動でタダ出しできるため手出しを抑止
        if (cardDef.id === 'NJ-BP01-060' && !me.channelUsedThisTurn) {
          return -140;
        }
        // トップ3枚同Lv期待値による動的ボーナス
        if (
          cardDef.id === 'NJ-BP01-036' ||
          cardDef.id === 'NJ-BP01-038' ||
          cardDef.id === 'NJ-BP01-039' ||
          cardDef.id === 'NJ-BP01-051' ||
          cardDef.id === 'NJ-BP01-058'
        ) {
          const p = estimateDeckLv3Ratio(me);
          const hitProb = p * p * p;
          if (cardDef.id === 'NJ-BP01-036') {
            // Lv0 P6000: 失敗すると自壊するため確率に応じて大きく上下
            return Math.round(hitProb * 90 - (1 - hitProb) * 80);
          }
          return Math.round(hitProb * 70);
        }
      }
      return 0;
    },
    evaluateCostRetention({ me, card, cardDef }) {
      if (card.fromField) return 0;
      // チャンネル起動でノーコスト設置できる熱き勝負師たちはコストに切らない
      if (cardDef.id === 'NJ-BP01-060' && !me.stage && !me.channelUsedThisTurn) {
        return 140;
      }
      // 場に熱き勝負師たちがあるなら、踏み倒し対象のLv5 #勝負師を温存
      if (
        me.stage?.cardId === 'NJ-BP01-060' &&
        cardDef.type === 'liver' &&
        cardDef.level === 5 &&
        cardDef.tags.includes('#勝負師')
      ) {
        return 90;
      }
      return 0;
    },
    evaluateSetBonus({ me, cardDef }) {
      // 熱き勝負師たちはセットエリアからもLv5 #勝負師を踏み倒せるため退避適性が高い
      if (
        me.stage?.cardId === 'NJ-BP01-060' &&
        cardDef.type === 'liver' &&
        cardDef.level === 5 &&
        cardDef.tags.includes('#勝負師')
      ) {
        return 55;
      }
      return 0;
    },
  },

  // =========================================================================
  // 6. 椎名唯華 (NJ-BP01-032 / #ゲーマー・#オカルト イベント連鎖軸)
  // =========================================================================
  'NJ-BP01-032': {
    defaultPersonality: 'control',
    evaluateMainBonus({ me, action, cardDef }) {
      if (action.type !== 'PLAY_CARD' || !cardDef) return 0;
      const hasShiinaLv1 = me.field.some((c) => c.cardId === 'NJ-BP01-041');
      const hasGamerEventInLog = me.log.some((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'event' && d.tags.includes('#ゲーマー');
      });

      if (cardDef.type === 'event' && cardDef.tags.includes('#ゲーマー')) {
        let bonus = hasShiinaLv1 ? 45 : 0;
        if (cardDef.id === 'NJ-BP01-055' && me.deckCount > 8) bonus += 45; // 霊の導き
        return bonus;
      }
      if (cardDef.id === 'NJ-BP01-043' && me.deckCount > 8) return 45; // 椎名Lv5
      if (
        (cardDef.id === 'NJ-BP01-033' || cardDef.id === 'NJ-BP01-035') &&
        hasGamerEventInLog
      ) {
        return 40; // 赤羽葉子 Lv1/Lv3
      }
      return 0;
    },
  },

  // =========================================================================
  // 7. 笹木咲 (NJ-SD03-001 / #ゲーマー ドロー＆リソース軸)
  // =========================================================================
  'NJ-SD03-001': {
    defaultPersonality: 'control',
    evaluateMainBonus({ me, opp, action, cardDef }) {
      if (action.type === 'ACTIVATE_STAGE' && me.stage?.cardId === 'NJ-SD03-016') {
        return me.deckCount <= 6 ? -120 : 70; // リロードポイント
      }
      if (action.type === 'PLAY_CARD' && cardDef) {
        if (cardDef.id === 'NJ-SD03-016' && !me.stage) return 65; // リロードポイント
        if (cardDef.id === 'NJ-SD03-006') return 40; // 本間ひまわりLv1
        if (cardDef.id === 'NJ-SD03-015') {
          // 怒りの台パン（全破壊）：劣勢時のみ高評価、優勢時は温存
          const diff = opp.field.length - me.field.length;
          return diff >= 2 ? 140 : -200;
        }
      }
      return 0;
    },
    evaluateCostRetention({ card, cardDef }) {
      if (card.fromField && cardDef.id === 'NJ-SD03-006') return 60; // 本間ひまわりLv1温存
      return 0;
    },
    evaluateBlockBonus(state, cpuId) {
      const me = state.players[cpuId];
      // チャンネル下が2枚（あと1枚で5枚補充ドロー）かつ手札が少ないならブロックを前向きに評価
      if (me.channelUnderCount >= 2 && me.hand.length <= 3) {
        return 50;
      }
      return 0;
    },
  },

  // =========================================================================
  // 8. 皇れお (NJ-BP01-061 / #学園 カラーコール連鎖軸)
  // =========================================================================
  'NJ-BP01-061': {
    defaultPersonality: 'aggro',
    evaluateMainBonus({ me, opp, action, cardDef }) {
      if (action.type === 'ACTIVATE_CHANNEL') {
        const hasFaceDown = opp.colorLine.some((c) => !c.faceUp);
        const hasReadyGakuen = me.field.some(
          (c) =>
            c.orientation === 'vertical' &&
            !c.cantColorCallThisTurn &&
            getCardDef(c.cardId).tags.includes('#学園'),
        );
        return hasFaceDown && hasReadyGakuen && me.hand.length >= 3 ? 60 : -60;
      }
      if (action.type === 'PLAY_CARD' && cardDef) {
        if (cardDef.id === 'NJ-BP01-089' && !me.stage) return 55; // 学園の保健室
        if (cardDef.id === 'NJ-BP01-073' && !me.stage) return 50; // 皇れおLv1（保健室サーチ）
        if (cardDef.id === 'NJ-BP01-074') {
          if (
            hasLogCardByName(me, '篠宮ゆの') &&
            hasLogCardByName(me, '城瀬いすみ') &&
            hasLogCardByName(me, '花籠つばさ')
          ) {
            return 70;
          }
        }
      }
      return 0;
    },
    evaluateCostRetention({ me, card, cardDef }) {
      if (card.fromField) return 0;
      if (cardDef.id === 'NJ-BP01-087' && !me.log.some((c) => c.cardId === 'NJ-BP01-087')) {
        return -25; // 学園の校章は花籠つばさLv2用に1枚ログにあると強い
      }
      if (
        (cardDef.name === '篠宮ゆの' ||
          cardDef.name === '城瀬いすみ' ||
          cardDef.name === '花籠つばさ') &&
        !hasLogCardByName(me, cardDef.name)
      ) {
        return -20;
      }
      return 0;
    },
    evaluateActionBonus({ me, opp, action }) {
      if (action.type !== 'COLOR_CALL') return 0;
      const caller = me.field.find((c) => c.instanceId === action.callerId);
      if (!caller) return 0;
      const def = getCardDef(caller.cardId);

      // 1) 城瀬いすみ Lv1: 相手カラー2枚表 → 最優先で先に動かす
      if (def.id === 'NJ-BP01-072' && opp.colorLine.some((c) => !c.faceUp)) {
        return 90;
      }
      // 2) 花籠つばさ Lv2: ログに学園の校章があれば全色付与 → 早めに行動
      if (
        def.id === 'NJ-BP01-078' &&
        me.log.some((c) => c.cardId === 'NJ-BP01-087')
      ) {
        return 80;
      }
      // 3) 皇れお Lv3: Lv0 #学園蘇生
      if (def.id === 'NJ-BP01-075' && me.field.length < 5) {
        return 55;
      }
      // 4) 篠宮ゆの Lv2: 他#学園をタテ戻し → 他にヨコの#学園がいるときに動かす（全員タテなら後回し）
      if (def.id === 'NJ-BP01-068') {
        const hasRestedAlly = me.field.some(
          (c) =>
            c.instanceId !== caller.instanceId &&
            c.orientation === 'horizontal' &&
            getCardDef(c.cardId).tags.includes('#学園'),
        );
        return hasRestedAlly ? 95 : -45;
      }
      return 0;
    },
  },

  // =========================================================================
  // 9. 加賀美ハヤト (NJ-SD04-001 / #エンカウンター 全表制圧軸)
  // =========================================================================
  'NJ-SD04-001': {
    defaultPersonality: 'aggro',
    adjustWeights(_me, opp, weights) {
      if (!isOppAllFaceUp(opp)) {
        weights.revealOppColor = Math.round(weights.revealOppColor * 2.0);
      }
    },
    evaluateMainBonus({ me, opp, action, cardDef }) {
      if (action.type !== 'PLAY_CARD' || !cardDef) return 0;
      const allUp = isOppAllFaceUp(opp);
      if (cardDef.id === 'NJ-SD04-016' && !me.stage) {
        return allUp ? 85 : 35; // アンコールステージ
      }
      if (cardDef.id === 'NJ-SD04-014') {
        return allUp ? 75 : 55; // スリーブ交換
      }
      if (cardDef.id === 'NJ-SD04-011' || cardDef.id === 'NJ-SD04-012') {
        return allUp ? 10 : 50; // 夜見れな Lv1/Lv2（相手カラー公開要員）
      }
      return 0;
    },
    evaluateActionBonus({ me, opp, action }) {
      if (action.type !== 'COLOR_CALL' && action.type !== 'ATTACK') return 0;
      const actorId = action.type === 'COLOR_CALL' ? action.callerId : action.attackerId;
      const actor = me.field.find((c) => c.instanceId === actorId);
      if (!actor) return 0;
      const def = getCardDef(actor.cardId);

      // 夜見れな Lv1: ターン終了時のチャンネル効果で即タテにして相手カラーをめくれるのでヨコにする価値大
      if (def.id === 'NJ-SD04-011' && !isOppAllFaceUp(opp)) {
        return 55;
      }
      // 加賀美ハヤト Lv3: 全表時は他ヨコ味方がいる状態でコールして再スタンド
      if (action.type === 'COLOR_CALL' && def.id === 'NJ-SD04-005' && isOppAllFaceUp(opp)) {
        const hasRestedAlly = me.field.some(
          (c) =>
            c.instanceId !== actor.instanceId &&
            c.orientation === 'horizontal' &&
            getCardDef(c.cardId).tags.includes('#エンカウンター'),
        );
        return hasRestedAlly ? 95 : -35;
      }
      return 0;
    },
  },

  // =========================================================================
  // 10. 石神のぞみ (NJ-BP01-091 / #特異性 Lv2進化軸)
  // =========================================================================
  'NJ-BP01-091': {
    defaultPersonality: 'aggro',
    evaluateMulligan(me) {
      return me.hand.some((h) => {
        if (!h.cardId) return false;
        const d = getCardDef(h.cardId);
        if (d.id === 'NJ-BP01-119') return true; // 掴み取るためのステージ
        if (TOKUI_LV2_SWAP_IDS.has(d.id)) return true; // 進化持ちLv2 #特異性
        return d.type === 'liver' && d.level <= 1;
      });
    },
    evaluateMainBonus({ me, action, cardDef }) {
      if (action.type === 'ACTIVATE_STAGE' && me.stage?.cardId === 'NJ-BP01-119') {
        return 70; // 掴み取るためのステージ起動
      }
      if (action.type === 'PLAY_CARD' && cardDef) {
        if (cardDef.id === 'NJ-BP01-119' && !me.stage) return 75;
        if (TOKUI_LV2_SWAP_IDS.has(cardDef.id)) return 60; // 進化持ちLv2 #特異性
        if (cardDef.type === 'liver' && cardDef.level === 2 && cardDef.tags.includes('#特異性')) {
          return 35;
        }
      }
      return 0;
    },
    evaluateCostRetention({ me, card, cardDef }) {
      if (card.fromField) return 0;
      // 仕込み手段（ステージ設置済み or 獅子堂あかり105が手札）があるときだけ、Lv3〜4を少し温存
      const hasTopSetup =
        me.stage?.cardId === 'NJ-BP01-119' ||
        me.hand.some((h) => h.cardId === 'NJ-BP01-105');
      if (
        hasTopSetup &&
        cardDef.type === 'liver' &&
        cardDef.level >= 3 &&
        cardDef.level <= 4 &&
        cardDef.tags.includes('#特異性')
      ) {
        return 45;
      }
      // 進化持ちLv2自体は軸カードなので温存
      if (TOKUI_LV2_SWAP_IDS.has(cardDef.id)) return 35;
      return 0;
    },
    evaluateActionBonus({ me, opp, action }) {
      if (action.type !== 'COLOR_CALL') return 0;
      const caller = me.field.find((c) => c.instanceId === action.callerId);
      if (!caller) return 0;
      const def = getCardDef(caller.cardId);
      if (def.level === 2 && def.tags.includes('#特異性')) {
        let bonus = 0;
        // チャンネル効果（相手カラー公開）が未発動なら最優先で先にコール
        if (!me.channelUsedThisTurn && opp.colorLine.some((c) => !c.faceUp)) {
          bonus += 85;
        }
        // 進化持ちLv2はトップ3枚踏み倒し＋手札回収のアドバンテージ大
        if (TOKUI_LV2_SWAP_IDS.has(def.id) && me.deckCount >= 3) {
          bonus += 45;
        }
        return bonus;
      }
      return 0;
    },
    resolveChoice({ me, opp, choice }) {
      const cont = choice.continuation;

      // 1) 進化確認 (tokui_lv2_swap): デッキ切れ直前で劣勢な場合以外は積極的にYES
      if (cont.type === 'confirm_optional' && cont.effectKind === 'tokui_lv2_swap') {
        const danger = me.deckCount <= 3 && me.nijiArea.length <= opp.nijiArea.length;
        return danger ? [] : ['YES'];
      }

      // 2) トップ仕込み (put_hand_to_top): 場に進化持ちLv2がいるならLv3〜4 #特異性（最優先: 倉持めるとSR）を仕込む
      if (cont.type === 'put_hand_to_top') {
        const hasSwapLv2Ready =
          me.field.some(
            (c) => c.orientation === 'vertical' && TOKUI_LV2_SWAP_IDS.has(c.cardId),
          ) || me.hand.some((h) => h.cardId && TOKUI_LV2_SWAP_IDS.has(h.cardId));

        if (hasSwapLv2Ready && choice.cards.length > 0) {
          const targets = choice.cards.filter((c) => {
            const d = getCardDef(c.cardId);
            return (
              d.type === 'liver' &&
              d.level >= 3 &&
              d.level <= 4 &&
              d.tags.includes('#特異性')
            );
          });
          if (targets.length > 0) {
            targets.sort((a, b) => {
              const scoreOf = (c: CardInstance) => {
                const d = getCardDef(c.cardId);
                return (d.id === 'NJ-BP01-104' ? 10000 : 0) + d.level * 1000 + (d.power ?? 0);
              };
              return scoreOf(b) - scoreOf(a);
            });
            return [targets[0]!.instanceId];
          }
        }
        return null;
      }

      // 3) 進化先選択 (top3 → summon_horizontal) or 石神トリガー蘇生 (log → summon_horizontal)
      if (cont.type === 'optional_zone_pick' && cont.actionKind === 'summon_horizontal') {
        const eligibleSet = choice.eligibleIds ? new Set(choice.eligibleIds) : null;
        const pool = choice.cards.filter(
          (c) => !eligibleSet || eligibleSet.has(c.instanceId),
        );
        if (pool.length === 0) return [];

        if (cont.sourceZone === 'top3') {
          // 倉持めるとSR(即タテ追撃) → 高Lv高パワーの#特異性
          const sorted = [...pool].sort((a, b) => {
            const scoreOf = (c: CardInstance) => {
              const d = getCardDef(c.cardId);
              return (
                (d.id === 'NJ-BP01-104' ? 20000 : 0) +
                (d.id === 'NJ-BP01-108' ? 5000 : 0) +
                d.level * 2000 +
                (d.power ?? 0)
              );
            };
            return scoreOf(b) - scoreOf(a);
          });
          return [sorted[0]!.instanceId];
        }

        if (cont.sourceZone === 'log') {
          // 石神トリガー: 次ターンに進化できるLv2 #特異性Rを最優先で蘇生
          const sorted = [...pool].sort((a, b) => {
            const scoreOf = (c: CardInstance) => {
              const d = getCardDef(c.cardId);
              return (TOKUI_LV2_SWAP_IDS.has(d.id) ? 10000 : 0) + d.level * 1000 + (d.power ?? 0);
            };
            return scoreOf(b) - scoreOf(a);
          });
          return [sorted[0]!.instanceId];
        }
      }

      return null;
    },
  },

  // =========================================================================
  // 13. リゼ・ヘルエスタ (NJ-BP01-062 / セットエリア活用 & #カーニバル)
  // =========================================================================
  'NJ-BP01-062': {
    defaultPersonality: 'control',
    evaluateMainBonus({ me, action, cardDef }) {
      if (action.type === 'ACTIVATE_CHANNEL' && me.setArea) {
        return 30;
      }
      if (action.type === 'ACTIVATE_STAGE' && me.stage?.cardId === 'NJ-BP01-090') {
        return 60;
      }
      if (action.type === 'PLAY_CARD' && cardDef) {
        if (cardDef.id === 'NJ-BP01-090' && !me.stage) return 45;
        if (cardDef.id === 'NJ-BP01-088' && me.setArea?.cardId) {
          const sDef = getCardDef(me.setArea.cardId);
          if (sDef.type === 'liver' && sDef.level <= 5 && sDef.tags.includes('#カーニバル')) {
            return 90;
          }
          return -80;
        }
        if (cardDef.id === 'NJ-BP01-085') return 55;
      }
      return 0;
    },
    evaluateSetBonus({ cardDef }) {
      if (cardDef.type === 'liver' && cardDef.tags.includes('#カーニバル') && cardDef.level >= 4) {
        return 80;
      }
      return 0;
    },
  },

  // =========================================================================
  // 14. 夜見れな (NJ-BP01-092 / トップ操作＆Lv+1進化マジック)
  // =========================================================================
  'NJ-BP01-092': {
    defaultPersonality: 'control',
    evaluateMainBonus({ me, action, cardDef }) {
      if (action.type === 'ACTIVATE_STAGE' && me.stage?.cardId === 'NJ-BP01-120') {
        return 60; // マジックステージでトップ仕込み
      }
      if (action.type === 'ACTIVATE_CHANNEL') {
        return me.deckCount > 4 ? 35 : -80;
      }
      if (action.type === 'PLAY_CARD' && cardDef) {
        if (cardDef.id === 'NJ-BP01-120' && !me.stage) return 55;
        if (cardDef.id === 'NJ-BP01-117' && me.deckCount >= 6) return 45;
      }
      return 0;
    },
  },

  // =========================================================================
  // 15. おせき班 (NJ-BP01-121 / #Brown ターン終了時バトンタッチ)
  // =========================================================================
  'NJ-BP01-121': {
    defaultPersonality: 'midrange',
    evaluateMainBonus({ action, cardDef }) {
      if (action.type === 'PLAY_CARD' && cardDef && cardDef.tags.includes('#Brown')) {
        return 25;
      }
      return 0;
    },
  },

  // =========================================================================
  // 16. さくゆい (NJ-BP01-122 / Lv5以上#ゲーマー展開＆イベント連鎖)
  // =========================================================================
  'NJ-BP01-122': {
    defaultPersonality: 'control',
    evaluateMainBonus({ action, cardDef }) {
      if (action.type === 'PLAY_CARD' && cardDef) {
        if (cardDef.type === 'liver' && cardDef.level >= 5 && cardDef.tags.includes('#ゲーマー')) {
          return 55;
        }
        if (cardDef.type === 'event' && cardDef.tags.includes('#ゲーマー')) {
          return 30;
        }
      }
      return 0;
    },
  },
};

export function getChannelAiStrategy(channelId: string): ChannelAiStrategy | undefined {
  return CHANNEL_AI_STRATEGIES[channelId];
}

export function getOpponentId(playerId: PlayerId): PlayerId {
  return opponentOf(playerId);
}

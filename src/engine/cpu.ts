import { getChannelAiStrategy } from './cpuChannelStrategies.ts';
import {
  canCardActivateMain,
  getActivateTargetScope,
  getCardEffect,
  getFieldCardCostValue,
  getPlayTargetScope,
  type AiEvalContext,
  type CpuPersonalityType,
} from './effects/index.ts';
import { opponentOf } from './gameEngine.ts';
import { getCardDef } from './starterCards.ts';
import {
  SEVEN_COLORS,
  type CardDefinition,
  type CardInstance,
  type GameAction,
  type GameState,
  type PendingBlock,
  type PendingChoice,
  type PlayerId,
  type SevenColor,
  type VisibleCardInstance,
  type VisibleGameState,
  type VisiblePlayerState,
} from './types.ts';

export type CpuPersonality = CpuPersonalityType;
export type CpuPersonalitySetting = 'auto' | CpuPersonality;

export interface CpuWeights {
  winLethal: number;
  avoidLethal: number;
  faceUpCallSuccess: number;
  faceDownCallPerColor: number;
  revealOppColor: number;
  winBattle: number;
  tradeBattle: number;
  loseBattle: number;
  gainHand: number;
  deployLiver: number;
  blockerValue: number;
  recycleValue: number;
}

export interface CpuProfile {
  personality: CpuPersonality;
  label: string;
  weights: CpuWeights;
}

export const CPU_PERSONALITY_LABELS: Record<CpuPersonality, string> = {
  aggro: 'アグロ型',
  midrange: 'ミッドレンジ型',
  control: 'コントロール型',
};

export const CPU_PERSONALITY_SETTING_LABELS: Record<CpuPersonalitySetting, string> = {
  auto: '自動（デッキに合わせる）',
  aggro: 'アグロ型',
  midrange: 'ミッドレンジ型',
  control: 'コントロール型',
};

const PERSONALITY_SCALE: CpuPersonality[] = ['aggro', 'midrange', 'control'];

/** チャンネルとデッキ構成から最適なCPU思考タイプを自動解決する */
export function resolveCpuPersonality(
  setting: CpuPersonalitySetting,
  channelId: string,
  deckCards?: { cardId: string; count: number }[],
): CpuPersonality {
  if (setting !== 'auto') return setting;

  const strategy = getChannelAiStrategy(channelId);
  const base: CpuPersonality = strategy?.defaultPersonality ?? 'midrange';
  let idx = PERSONALITY_SCALE.indexOf(base);

  if (deckCards && deckCards.length > 0) {
    let lowLiver = 0;
    let blockers = 0;
    let events = 0;
    for (const entry of deckCards) {
      const d = getCardDef(entry.cardId);
      if (d.type === 'liver' && d.level <= 2) lowLiver += entry.count;
      if (d.hasBlocker) blockers += entry.count;
      if (d.type === 'event') events += entry.count;
    }
    // 極端にコントロール寄り／アグロ寄りのカスタム構築なら1段階シフト
    if (blockers + events >= 18) idx = Math.min(2, idx + 1);
    if (lowLiver >= 32 && blockers <= 4) idx = Math.max(0, idx - 1);
  }

  return PERSONALITY_SCALE[idx] ?? 'midrange';
}

export const CPU_PROFILES: Record<CpuPersonality, CpuProfile> = {
  aggro: {
    personality: 'aggro',
    label: 'アグロ型',
    weights: {
      winLethal: 10000,
      avoidLethal: 9000,
      faceUpCallSuccess: 155,
      faceDownCallPerColor: 32,
      revealOppColor: 60,
      winBattle: 108,
      tradeBattle: 0,
      loseBattle: -80,
      gainHand: 35,
      deployLiver: 65,
      blockerValue: 15,
      recycleValue: 25,
    },
  },
  midrange: {
    personality: 'midrange',
    label: 'ミッドレンジ型',
    weights: {
      winLethal: 10000,
      avoidLethal: 9000,
      faceUpCallSuccess: 120,
      faceDownCallPerColor: 24,
      revealOppColor: 45,
      winBattle: 135,
      tradeBattle: 25,
      loseBattle: -100,
      gainHand: 55,
      deployLiver: 55,
      blockerValue: 40,
      recycleValue: 45,
    },
  },
  control: {
    personality: 'control',
    label: 'コントロール型',
    weights: {
      winLethal: 10000,
      avoidLethal: 9000,
      faceUpCallSuccess: 90,
      faceDownCallPerColor: 18,
      revealOppColor: 30,
      winBattle: 130,
      tradeBattle: 40,
      loseBattle: -120,
      gainHand: 80,
      deployLiver: 40,
      blockerValue: 75,
      recycleValue: 65,
    },
  },
};

export const MAX_CPU_ACTIONS_PER_TURN = 30;

/** CPUが今すぐアクションを返す必要があるか判定する */
export function isCpuTurn(
  state: GameState | VisibleGameState,
  cpuId: PlayerId,
): boolean {
  if (state.phase === 'gameover') return false;
  if (state.pendingChoice) return state.pendingChoice.playerId === cpuId;
  if (state.pendingBlock) return state.pendingBlock.defenderPlayerId === cpuId;
  if (state.phase === 'mulligan') return !state.players[cpuId].mulliganDone;
  return state.activePlayer === cpuId;
}

/** 盤面状況に応じた動的補正済みウェイトを取得 */
function getAdjustedWeights(
  state: VisibleGameState,
  cpuId: PlayerId,
  profile: CpuProfile,
): CpuWeights {
  const me = state.players[cpuId];
  const opp = state.players[opponentOf(cpuId)];
  const w: CpuWeights = { ...profile.weights };

  // 終盤のリーサル意識：自分のにじエリアが5色以上なら打点・コール系を強化
  if (me.nijiArea.length >= 5) {
    const mult =
      profile.personality === 'control'
        ? 1.75
        : profile.personality === 'midrange'
          ? 1.6
          : 1.5;
    w.faceUpCallSuccess = Math.round(w.faceUpCallSuccess * mult);
    w.faceDownCallPerColor = Math.round(w.faceDownCallPerColor * mult);
    w.revealOppColor = Math.round(w.revealOppColor * mult);
  }

  // 防御シフト：相手のにじエリアが5色以上ならブロッカー・相手撃破を強化
  if (opp.nijiArea.length >= 5) {
    const mult = 1.5;
    w.blockerValue = Math.round(w.blockerValue * mult);
    w.winBattle = Math.round(w.winBattle * mult);
    if (w.tradeBattle < 0) w.tradeBattle = 20;
    else w.tradeBattle = Math.round(w.tradeBattle * 1.25);
  }

  // 盤面の頭数差による攻守バランス補正
  const fieldDiff = me.field.length - opp.field.length;
  if (fieldDiff <= -2) {
    // 盤面で大きく押されているときはバトル撃破を優先して盤面を返す
    w.winBattle = Math.round(w.winBattle * 1.25);
    w.tradeBattle += 15;
  } else if (fieldDiff === -1 && profile.personality === 'aggro') {
    w.winBattle = Math.round(w.winBattle * 1.12);
  } else if (fieldDiff >= 2) {
    // 盤面優位ならカラーコールで押し切る
    w.faceUpCallSuccess = Math.round(w.faceUpCallSuccess * 1.15);
    w.faceDownCallPerColor = Math.round(w.faceDownCallPerColor * 1.15);
  }

  // チャンネル特有のウェイト補正（例：加賀美ハヤトの相手カラー公開強化）
  const strategy = getChannelAiStrategy(me.channel.id);
  strategy?.adjustWeights?.(me, opp, w);

  return w;
}

/** VisiblePlayerState 用の実効パワー算出 */
function getVisibleEffectivePower(
  player: VisiblePlayerState,
  instance: CardInstance,
  isOpponentTurn: boolean,
): number {
  const def = getCardDef(instance.cardId);
  let bonus = instance.powerModifier;

  // 倉持めると Lv1 (NJ-BP01-101)
  if (def.id === 'NJ-BP01-101') {
    const hasLv3 = player.field.some((c) => {
      const d = getCardDef(c.cardId);
      return d.level >= 3 && d.tags.includes('#特異性');
    });
    if (hasLv3) bonus += 2000;
  }

  // 獅子堂あかり Lv1 (NJ-BP01-106)
  if (isOpponentTurn && def.tags.includes('#特異性') && def.name !== '獅子堂あかり') {
    const akariCount = player.field.filter(
      (c) => c.cardId === 'NJ-BP01-106' && c.orientation === 'horizontal',
    ).length;
    bonus += akariCount * 1000;
  }

  return Math.max(0, (def.power ?? 0) + bonus);
}

function hasSharedTag(a: CardDefinition, b: CardDefinition): boolean {
  return a.tags.some((t) => b.tags.includes(t));
}

function canSatisfyLimitedCondition(
  def: CardDefinition,
  channel: CardDefinition,
): boolean {
  const txt = def.text;
  if (txt.includes('限定:同じ#') && !hasSharedTag(def, channel)) {
    return false;
  }
  const tagMatch = txt.match(/限定:(#[^\s\n】]+)/);
  if (tagMatch?.[1] && !channel.tags.includes(tagMatch[1])) {
    return false;
  }
  const nameMatch = txt.match(/限定:「([^」]+)」/);
  if (nameMatch?.[1] && channel.name !== nameMatch[1]) {
    return false;
  }
  return true;
}

/** 相手カラーラインの未公開色一覧を推定（既知色：自にじエリア＋相手表向きカラーラインを除外） */
function getRemainingUnknownColors(
  me: VisiblePlayerState,
  opp: VisiblePlayerState,
): SevenColor[] {
  const known = new Set<SevenColor>();
  for (const c of me.nijiArea) known.add(c.color);
  for (const c of opp.colorLine) {
    if (c.faceUp && c.color) known.add(c.color);
  }
  return SEVEN_COLORS.filter((c) => !known.has(c));
}

function cardMatchesColor(
  card: CardInstance,
  def: CardDefinition,
  color: SevenColor,
): boolean {
  if (card.allColorsThisTurn) return true;
  return def.colors.includes(color);
}

/** 指定ライバーが相手の表向きカラーに確定一致してコール可能か */
function canGuaranteedFaceUpCall(
  card: CardInstance,
  opp: VisiblePlayerState,
): boolean {
  if (card.orientation !== 'vertical' || card.cantColorCallThisTurn) return false;
  const def = getCardDef(card.cardId);
  return opp.colorLine.some(
    (cc) => cc.faceUp && cc.color !== null && cardMatchesColor(card, def, cc.color),
  );
}

/** 現盤面のままアクションフェイズへ進めば確定リーサルが成立するか */
function hasGuaranteedLethalOnBoard(
  state: VisibleGameState,
  cpuId: PlayerId,
): boolean {
  // 先攻1ターン目はアクションフェイズがない
  if (state.turn <= 1) return false;

  const me = state.players[cpuId];
  const opp = state.players[opponentOf(cpuId)];
  const need = 7 - me.nijiArea.length;
  if (need <= 0) return true;

  const faceUpColors = opp.colorLine
    .filter((cc) => cc.faceUp && cc.color !== null)
    .map((cc) => cc.color!);
  if (faceUpColors.length < need) return false;

  const oppBlockers = opp.field.filter(
    (c) =>
      c.orientation === 'vertical' &&
      !c.cantBlockThisTurn &&
      getCardDef(c.cardId).hasBlocker,
  ).length;

  // 相手チャンネル「でびでび・でびるチャンネル」の初回カラーコール中止チェック
  const hasDebiruCancel =
    opp.channel.id === 'NJ-BP01-002' &&
    !opp.channelUsedThisTurn &&
    opp.field.some(
      (c) =>
        c.orientation === 'horizontal' &&
        getCardDef(c.cardId).name === 'でびでび・でびる',
    );

  // 表向きカラーに一致するタテ向きライバーを集計（SPコールはブロック不可）
  const readyCallers = me.field.filter(
    (c) => c.orientation === 'vertical' && !c.cantColorCallThisTurn,
  );
  const remainingColors = [...faceUpColors];
  let spHits = 0;
  let normalHits = 0;

  // SPコール持ちを先に割り当て
  const sortedCallers = [...readyCallers].sort(
    (a, b) =>
      Number(Boolean(getCardDef(b.cardId).hasSpCall)) -
      Number(Boolean(getCardDef(a.cardId).hasSpCall)),
  );
  for (const caller of sortedCallers) {
    const def = getCardDef(caller.cardId);
    const idx = remainingColors.findIndex((col) => cardMatchesColor(caller, def, col));
    if (idx === -1) continue;
    remainingColors.splice(idx, 1);
    if (def.hasSpCall) spHits++;
    else normalHits++;
  }

  // でびでび・でびる中止が1回ある場合は確定打点を1減らす
  const cancelTax = hasDebiruCancel ? 1 : 0;
  const guaranteedHits = Math.max(
    0,
    spHits + Math.max(0, normalHits - oppBlockers) - cancelTax,
  );
  return guaranteedHits >= need;
}

/** 山札切れ警戒中かどうか */
function isDeckOutDanger(me: VisiblePlayerState, opp: VisiblePlayerState): boolean {
  return me.deckCount <= 5 && me.nijiArea.length <= opp.nijiArea.length;
}

/** 手札・候補カードの汎用的な保持価値（高いほど温存・サーチしたい） */
function evaluateCardKeepValue(
  def: CardDefinition,
  me: VisiblePlayerState,
  opp: VisiblePlayerState,
  w: CpuWeights,
): number {
  if (!canSatisfyLimitedCondition(def, me.channel)) return -100;

  let val = 20;
  if (def.type === 'liver') {
    val += (def.power ?? 0) / 100;
    val += def.colors.length * 14;
    if (def.hasBlocker) val += w.blockerValue * 0.5;
    if (def.hasSpCall) val += 35;

    // 序盤は低レベルを重視、中盤以降は高パワーを重視
    if (me.field.length <= 1) {
      if (def.level <= 1) val += 45;
      else if (def.level === 2) val += 20;
      else val -= def.level * 12;
    } else {
      val -= def.level * 6;
    }
  } else if (def.type === 'stage') {
    // ステージ未設置なら高価値、既に同系統ありなら低価値
    val += me.stage ? -15 : 55;
  } else if (def.type === 'event') {
    val += 30 - def.level * 5;
    if (def.text.includes('引く') || def.text.includes('手札に加え')) {
      val += isDeckOutDanger(me, opp) ? -60 : w.gainHand * 0.4;
    }
    if (def.text.includes('表向き')) {
      val += w.revealOppColor * 0.6;
    }
  }

  return val;
}

/** 場にいるライバーの盤面価値（高いほど失いたくない） */
function evaluateFieldLiverValue(
  card: CardInstance,
  owner: VisiblePlayerState,
  isOpponentTurn: boolean,
  w: CpuWeights,
): number {
  const def = getCardDef(card.cardId);
  const power = getVisibleEffectivePower(owner, card, isOpponentTurn);
  let val = 35 + power / 80 + def.colors.length * 10;
  if (def.hasBlocker) val += w.blockerValue * 0.7;
  if (def.hasSpCall) val += 25;
  if (card.orientation === 'vertical') val += 15;
  return val;
}

/** コストとして支払う優先順位（値が小さいほどコストとして切りやすい） */
function evaluateCostRetentionScore(
  state: VisibleGameState,
  cpuId: PlayerId,
  card: { instanceId: string; cardId: string; fromField: boolean; orientation?: string },
  playingDef: CardDefinition,
  me: VisiblePlayerState,
  opp: VisiblePlayerState,
  w: CpuWeights,
): number {
  const def = getCardDef(card.cardId);
  const strategy = getChannelAiStrategy(me.channel.id);
  const channelDelta =
    strategy?.evaluateCostRetention?.({
      state,
      cpuId,
      me,
      opp,
      card,
      cardDef: def,
      playingDef,
    }) ?? 0;

  if (card.fromField) {
    const fieldCard = me.field.find((c) => c.instanceId === card.instanceId);
    const power = fieldCard ? getVisibleEffectivePower(me, fieldCard, false) : (def.power ?? 0);
    const costVal = getFieldCardCostValue(playingDef, def);
    // 場のライバーは原則温存し、手札から優先してコストを支払う
    let score = 220 + power / 60 + def.colors.length * 12;
    if (card.orientation === 'vertical') score += 80;
    else score -= 35;
    if (def.hasBlocker) score += w.blockerValue * 0.8;
    // 表向きカラーに一致するタテ向きライバー（特にリーサル圏内）は絶対にコストにしない
    if (fieldCard && canGuaranteedFaceUpCall(fieldCard, opp)) {
      score += me.nijiArea.length >= 6 ? 10000 : 350;
    }
    // コスト価値2のカードは効率が良いので、手札節約の選択肢として優先度を上げる
    if (costVal >= 2 && playingDef.level >= 2) score -= 140;
    return score + channelDelta;
  }

  // 手札コスト（場より圧倒的に優先してコストに使う）
  if (!canSatisfyLimitedCondition(def, me.channel)) return -200;
  if (def.type === 'stage' && me.stage) return -80;

  let score = evaluateCardKeepValue(def, me, opp, w);
  // 自分のレベルより高く今は出しにくいカードはコスト候補にしやすい
  const playableBudget = me.hand.length - 1;
  if (def.level > playableBudget) score -= 40;
  return score + channelDelta;
}

/** PLAY_CARD 用の代表的なコスト支払い組み合わせを1つ選定 */
function selectBestCostIds(
  state: VisibleGameState,
  cpuId: PlayerId,
  playingCard: VisibleCardInstance,
  playingDef: CardDefinition,
  me: VisiblePlayerState,
  opp: VisiblePlayerState,
  w: CpuWeights,
): { costCardIds: string[]; paidFieldCount: number; paidHandCount: number; costPenalty: number } | null {
  const required = playingDef.level;
  const needFieldSlot = playingDef.type === 'liver' && me.field.length >= 5;

  if (required === 0) {
    if (needFieldSlot) return null;
    return { costCardIds: [], paidFieldCount: 0, paidHandCount: 0, costPenalty: 0 };
  }

  type CostCandidate = {
    instanceId: string;
    cardId: string;
    fromField: boolean;
    orientation?: string;
    costValue: number;
    retention: number;
  };

  const candidates: CostCandidate[] = [];

  for (const h of me.hand) {
    if (h.instanceId === playingCard.instanceId || !h.cardId) continue;
    candidates.push({
      instanceId: h.instanceId,
      cardId: h.cardId,
      fromField: false,
      costValue: 1,
      retention: evaluateCostRetentionScore(
        state,
        cpuId,
        { instanceId: h.instanceId, cardId: h.cardId, fromField: false },
        playingDef,
        me,
        opp,
        w,
      ),
    });
  }

  for (const f of me.field) {
    if (f.instanceId === playingCard.instanceId) continue;
    const fDef = getCardDef(f.cardId);
    candidates.push({
      instanceId: f.instanceId,
      cardId: f.cardId,
      fromField: true,
      orientation: f.orientation,
      costValue: getFieldCardCostValue(playingDef, fDef),
      retention: evaluateCostRetentionScore(
        state,
        cpuId,
        {
          instanceId: f.instanceId,
          cardId: f.cardId,
          fromField: true,
          orientation: f.orientation,
        },
        playingDef,
        me,
        opp,
        w,
      ),
    });
  }

  // 温存スコアの低い（切りやすい）順に並べる
  candidates.sort((a, b) => a.retention - b.retention);

  const chosen: CostCandidate[] = [];
  let totalValue = 0;

  // 場が5枚満杯でライバーを出す場合、まず場のカードを1枚確保する
  if (needFieldSlot) {
    const firstField = candidates.find((c) => c.fromField);
    if (!firstField) return null;
    chosen.push(firstField);
    totalValue += firstField.costValue;
  }

  for (const cand of candidates) {
    if (totalValue >= required) break;
    if (chosen.some((c) => c.instanceId === cand.instanceId)) continue;
    // オーバーペイチェック（gameEngine.ts の条件: costValue > level && costValue - 1 >= level はNG）
    const nextVal = totalValue + cand.costValue;
    if (nextVal > required && nextVal - 1 >= required) {
      continue;
    }
    chosen.push(cand);
    totalValue = nextVal;
  }

  if (totalValue < required) return null;
  if (totalValue > required && totalValue - 1 >= required) return null;

  let paidFieldCount = 0;
  let paidHandCount = 0;
  let costPenalty = 0;
  // 手札が多いほどコストとして気軽に使いやすい（毎ターン2ドローあるため手札を抱えすぎない）
  const excessHandDiscount = Math.max(0, me.hand.length - 3) * 3;
  const perHandCostPenalty = Math.max(
    8,
    Math.min(w.gainHand * 0.28, 22) - excessHandDiscount,
  );
  for (const c of chosen) {
    if (c.fromField) {
      paidFieldCount++;
      const fCard = me.field.find((f) => f.instanceId === c.instanceId);
      if (fCard) {
        const fDef = getCardDef(fCard.cardId);
        costPenalty += evaluateFieldLiverValue(fCard, me, false, w) * 1.1;
        // 場が満杯でもコスト軽減(価値2)でもないのに、未行動(タテ向き)ライバーをコストに潰す行為を強く抑止
        if (!needFieldSlot && c.costValue < 2 && fCard.orientation === 'vertical') {
          costPenalty += 70;
          if (playingDef.type === 'liver') {
            const fPower = getVisibleEffectivePower(me, fCard, false);
            const pPower = playingDef.power ?? 0;
            if (pPower < fPower || playingDef.level < fDef.level) {
              costPenalty += 80;
            }
          }
        }
        // 確定打点・リーサル要員ライバーをコストに潰す行為を強く禁止
        if (canGuaranteedFaceUpCall(fCard, opp)) {
          costPenalty += me.nijiArea.length >= 6 ? w.winLethal : w.faceUpCallSuccess;
        }
      }
    } else {
      paidHandCount++;
      costPenalty += perHandCostPenalty;
    }
  }

  return {
    costCardIds: chosen.map((c) => c.instanceId),
    paidFieldCount,
    paidHandCount,
    costPenalty,
  };
}

/** テキストベースの汎用効果ボーナス見積もり（カード個別if分岐を避けた共通ヒューリスティック） */
function estimateGenericEffectBonus(
  def: CardDefinition,
  me: VisiblePlayerState,
  opp: VisiblePlayerState,
  w: CpuWeights,
): number {
  const txt = def.text;
  let bonus = 0;

  const deckDanger = isDeckOutDanger(me, opp);

  // 情報増加・ドロー系（メインフェーズで優先したい）
  if (txt.includes('デッキの上から') && (txt.includes('見る') || txt.includes('公開'))) {
    bonus += deckDanger ? -120 : w.gainHand * 0.85 + 25;
  }
  if (txt.includes('1枚引く') || txt.includes('カードを引く')) {
    bonus += deckDanger ? -220 : w.gainHand + 15;
  }
  if (txt.includes('2枚引く')) {
    bonus += deckDanger ? -300 : w.gainHand * 1.9 + 20;
  }

  // 相手カラー公開
  if (txt.includes('カラーカード') && txt.includes('表向き')) {
    const faceDownCount = opp.colorLine.filter((c) => !c.faceUp).length;
    if (faceDownCount > 0) bonus += w.revealOppColor;
  }

  // トラッシュ（ログ）からの蘇生・回収
  if (txt.includes('ログから') && me.log.length > 0) {
    bonus += w.recycleValue;
  }

  // 相手ライバー除去・ヨコ化・フリーズ・パワーダウン
  if (opp.field.length > 0) {
    if (txt.includes('相手の') && (txt.includes('ログに置く') || txt.includes('手札に戻す'))) {
      bonus += w.winBattle * 0.9;
    } else if (txt.includes('相手の') && (txt.includes('ヨコにする') || txt.includes('パワー-'))) {
      bonus += w.winBattle * 0.45;
    }
  }

  // 自ライバーのタテ戻し・パワーアップ
  if (txt.includes('タテにする')) {
    const restedCount = me.field.filter((c) => c.orientation === 'horizontal').length;
    if (restedCount > 0) bonus += w.deployLiver * 0.8;
  }
  if (txt.includes('パワー+')) {
    bonus += 25;
  }

  return bonus;
}

/** 効果の対象（targetInstanceId）の最適候補を選ぶ */
function pickBestTarget(
  scope: 'none' | 'my_field' | 'opp_field',
  me: VisiblePlayerState,
  opp: VisiblePlayerState,
  w: CpuWeights,
): string | undefined {
  if (scope === 'none') return undefined;
  if (scope === 'my_field') {
    if (me.field.length === 0) return undefined;
    // パワー・価値が高い味方を優先（タテ戻し等の場合はヨコ優先もあるが汎用的に高価値）
    const sorted = [...me.field].sort(
      (a, b) =>
        evaluateFieldLiverValue(b, me, false, w) -
        evaluateFieldLiverValue(a, me, false, w),
    );
    return sorted[0]?.instanceId;
  }
  if (scope === 'opp_field') {
    if (opp.field.length === 0) return undefined;
    const sorted = [...opp.field].sort(
      (a, b) =>
        evaluateFieldLiverValue(b, opp, true, w) -
        evaluateFieldLiverValue(a, opp, true, w),
    );
    return sorted[0]?.instanceId;
  }
  return undefined;
}

/** マリガン判断 */
function decideMulligan(
  state: VisibleGameState,
  cpuId: PlayerId,
): GameAction {
  const me = state.players[cpuId];
  const strategy = getChannelAiStrategy(me.channel.id);
  const channelKeep = strategy?.evaluateMulligan?.(me);
  if (typeof channelKeep === 'boolean') {
    return {
      type: 'MULLIGAN',
      playerId: cpuId,
      redraw: !channelKeep,
    };
  }

  const hasLowCostPlayable = me.hand.some((c) => {
    if (!c.cardId) return false;
    const def = getCardDef(c.cardId);
    if (!canSatisfyLimitedCondition(def, me.channel)) return false;
    if (def.type === 'stage' && def.level <= 1) return true;
    return def.type === 'liver' && def.level <= 1;
  });

  // Lv0〜1の初動が1枚もなければ引き直す
  return {
    type: 'MULLIGAN',
    playerId: cpuId,
    redraw: !hasLowCostPlayable,
  };
}

/** 効果選択（pendingChoice）判断 */
function decidePendingChoice(
  state: VisibleGameState,
  cpuId: PlayerId,
  choice: PendingChoice,
  w: CpuWeights,
): GameAction {
  const me = state.players[cpuId];
  const opp = state.players[opponentOf(cpuId)];
  const cont = choice.continuation;

  // チャンネル専用の選択ロジックがあれば優先
  const strategy = getChannelAiStrategy(me.channel.id);
  const overrideIds = strategy?.resolveChoice?.({
    state,
    cpuId,
    me,
    opp,
    choice,
  });
  if (overrideIds !== null && overrideIds !== undefined) {
    return {
      type: 'RESOLVE_CHOICE',
      playerId: cpuId,
      selectedIds: overrideIds,
    };
  }

  if (choice.kind === 'confirm') {
    let shouldConfirm = true;
    if (cont.type === 'confirm_optional') {
      if (cont.effectKind === 'tokui_lv2_swap') {
        shouldConfirm = !isDeckOutDanger(me, opp) && me.deckCount >= 3;
      } else if (cont.effectKind === 'fushimi_gaku_revive') {
        shouldConfirm = me.hand.length >= 2;
      } else if (cont.effectKind === 'encore_stage') {
        shouldConfirm = me.field.length < 5;
      }
    }
    return {
      type: 'RESOLVE_CHOICE',
      playerId: cpuId,
      selectedIds: shouldConfirm ? ['YES'] : [],
    };
  }

  if (choice.kind === 'order_cards') {
    const isTopOrBottom =
      cont.type === 'order_to_deck' && cont.position === 'top_or_bottom';
    const allDeckLv3 = choice.cards.every((c) => {
      const d = getCardDef(c.cardId);
      return d.id === 'NJ-BP01-048' || d.level === 3;
    });
    const isTop =
      (cont.type === 'order_to_deck' && cont.position === 'top') ||
      (isTopOrBottom && allDeckLv3);
    const sorted = [...choice.cards].sort((a, b) => {
      const va = evaluateCardKeepValue(getCardDef(a.cardId), me, opp, w);
      const vb = evaluateCardKeepValue(getCardDef(b.cardId), me, opp, w);
      return isTop ? vb - va : va - vb;
    });
    const ids = sorted.map((c) => c.instanceId);
    return {
      type: 'RESOLVE_CHOICE',
      playerId: cpuId,
      selectedIds: isTopOrBottom ? [isTop ? 'TOP' : 'BOTTOM', ...ids] : ids,
    };
  }

  if (choice.kind === 'pick_from_hand') {
    const eligibleSet = choice.eligibleIds ? new Set(choice.eligibleIds) : null;
    const pool = choice.cards.filter(
      (c) => !eligibleSet || eligibleSet.has(c.instanceId),
    );
    if (pool.length === 0) {
      return { type: 'RESOLVE_CHOICE', playerId: cpuId, selectedIds: [] };
    }

    // 任意コスト破棄（discard_hand_for_effect）は手札が少なすぎる場合スキップも検討
    if (
      choice.canSkip &&
      cont.type === 'discard_hand_for_effect' &&
      me.hand.length <= 1
    ) {
      return { type: 'RESOLVE_CHOICE', playerId: cpuId, selectedIds: [] };
    }

    // put_hand_to_top は「捨てる」のではなく「次に引く／トップ参照でめくるカードを仕込む」
    if (cont.type === 'put_hand_to_top') {
      const sorted = [...pool].sort(
        (a, b) =>
          evaluateCardKeepValue(getCardDef(b.cardId), me, opp, w) -
          evaluateCardKeepValue(getCardDef(a.cardId), me, opp, w),
      );
      return {
        type: 'RESOLVE_CHOICE',
        playerId: cpuId,
        selectedIds: [sorted[0]!.instanceId],
      };
    }

    // 最も手放してよい（保持価値の低い）カードを選択
    const sorted = [...pool].sort(
      (a, b) =>
        evaluateCardKeepValue(getCardDef(a.cardId), me, opp, w) -
        evaluateCardKeepValue(getCardDef(b.cardId), me, opp, w),
    );
    return {
      type: 'RESOLVE_CHOICE',
      playerId: cpuId,
      selectedIds: [sorted[0]!.instanceId],
    };
  }

  if (choice.kind === 'pick_multiple') {
    const eligibleSet = choice.eligibleIds ? new Set(choice.eligibleIds) : null;
    const pool = choice.cards.filter(
      (c) => !eligibleSet || eligibleSet.has(c.instanceId),
    );
    const maxSel = Math.min(choice.maxSelect ?? pool.length, pool.length);
    if (pool.length === 0 || maxSel === 0) {
      return { type: 'RESOLVE_CHOICE', playerId: cpuId, selectedIds: [] };
    }
    if (cont.type === 'pick_opp_field_effect') {
      const sorted = [...pool].sort(
        (a, b) =>
          evaluateFieldLiverValue(b, opp, true, w) -
          evaluateFieldLiverValue(a, opp, true, w),
      );
      return {
        type: 'RESOLVE_CHOICE',
        playerId: cpuId,
        selectedIds: sorted.slice(0, maxSel).map((c) => c.instanceId),
      };
    }
    const sorted = [...pool].sort(
      (a, b) =>
        evaluateCardKeepValue(getCardDef(b.cardId), me, opp, w) -
        evaluateCardKeepValue(getCardDef(a.cardId), me, opp, w),
    );
    return {
      type: 'RESOLVE_CHOICE',
      playerId: cpuId,
      selectedIds: sorted.slice(0, maxSel).map((c) => c.instanceId),
    };
  }

  // pick_from_cards
  const eligibleSet = choice.eligibleIds ? new Set(choice.eligibleIds) : null;
  const pool = choice.cards.filter(
    (c) => !eligibleSet || eligibleSet.has(c.instanceId),
  );

  if (pool.length === 0) {
    return { type: 'RESOLVE_CHOICE', playerId: cpuId, selectedIds: [] };
  }

  if (cont.type === 'pick_opp_field_effect') {
    const sorted = [...pool].sort((a, b) => {
      let scoreA = evaluateFieldLiverValue(a, opp, true, w);
      let scoreB = evaluateFieldLiverValue(b, opp, true, w);
      if (cont.effectKind === 'cant_block') {
        if (getCardDef(a.cardId).hasBlocker && a.orientation === 'vertical') scoreA += 500;
        if (getCardDef(b.cardId).hasBlocker && b.orientation === 'vertical') scoreB += 500;
      } else if (cont.effectKind === 'cant_color_call') {
        if (a.orientation === 'vertical' && !a.cantColorCallThisTurn) scoreA += 300;
        if (b.orientation === 'vertical' && !b.cantColorCallThisTurn) scoreB += 300;
      }
      return scoreB - scoreA;
    });
    return {
      type: 'RESOLVE_CHOICE',
      playerId: cpuId,
      selectedIds: [sorted[0]!.instanceId],
    };
  }

  if (cont.type === 'sacrifice_field_for_effect') {
    // 生贄にするなら最も価値の低い味方を選ぶ。ただし見返りより損ならスキップ
    const sorted = [...pool].sort(
      (a, b) =>
        evaluateFieldLiverValue(a, me, false, w) -
        evaluateFieldLiverValue(b, me, false, w),
    );
    const weakest = sorted[0]!;
    const loss = evaluateFieldLiverValue(weakest, me, false, w);
    const gain = w.winBattle;
    if (choice.canSkip && gain <= loss) {
      return { type: 'RESOLVE_CHOICE', playerId: cpuId, selectedIds: [] };
    }
    return {
      type: 'RESOLVE_CHOICE',
      playerId: cpuId,
      selectedIds: [weakest.instanceId],
    };
  }

  if (cont.type === 'pick_field_effect') {
    // タテ戻しや全色付与は最も価値の高いライバーを選ぶ
    const sorted = [...pool].sort((a, b) => {
      const bonusA =
        cont.effectKind === 'stand_one' && a.orientation === 'horizontal' ? 100 : 0;
      const bonusB =
        cont.effectKind === 'stand_one' && b.orientation === 'horizontal' ? 100 : 0;
      return (
        evaluateFieldLiverValue(b, me, false, w) +
        bonusB -
        (evaluateFieldLiverValue(a, me, false, w) + bonusA)
      );
    });
    return {
      type: 'RESOLVE_CHOICE',
      playerId: cpuId,
      selectedIds: [sorted[0]!.instanceId],
    };
  }

  // デフォルト（サーチ・蘇生・イベント発動等）：最も価値の高いカードを選択
  const sorted = [...pool].sort(
    (a, b) =>
      evaluateCardKeepValue(getCardDef(b.cardId), me, opp, w) -
      evaluateCardKeepValue(getCardDef(a.cardId), me, opp, w),
  );
  return {
    type: 'RESOLVE_CHOICE',
    playerId: cpuId,
    selectedIds: [sorted[0]!.instanceId],
  };
}

/** ブロック応答（pendingBlock）判断 */
function decidePendingBlock(
  state: VisibleGameState,
  cpuId: PlayerId,
  pb: PendingBlock,
  w: CpuWeights,
): GameAction {
  const me = state.players[cpuId];
  const opp = state.players[pb.attackerPlayerId];
  const attacker = opp.field.find((c) => c.instanceId === pb.attackerInstanceId);

  if (!attacker) {
    return { type: 'RESPOND_BLOCK', playerId: cpuId, blockerInstanceId: null };
  }

  const atkDef = getCardDef(attacker.cardId);
  const atkPower = getVisibleEffectivePower(opp, attacker, false);

  // ブロックしなかった場合の損失を見積もる（正の値 = ブロックせずに受けるダメージ）
  let unblockLoss = 0;
  let isLethalThreat = false;

  if (pb.kind === 'color_call' && pb.targetColorCardId) {
    const colorCard = me.colorLine.find((c) => c.id === pb.targetColorCardId);
    const oppNearWin = opp.nijiArea.length >= 6;
    if (colorCard?.faceUp && colorCard.color) {
      const guaranteedHit = cardMatchesColor(attacker, atkDef, colorCard.color);
      if (guaranteedHit) {
        if (oppNearWin) {
          isLethalThreat = true;
          unblockLoss = w.avoidLethal;
        } else {
          unblockLoss = w.faceUpCallSuccess + 40;
        }
      } else {
        // 表向きで色不一致なら通しても失敗する
        unblockLoss = 0;
      }
    } else {
      // 裏向きカラーコール：相手視点の未公開色からヒット確率を推定
      const unknownColors = getRemainingUnknownColors(opp, me);
      const matchCount = attacker.allColorsThisTurn
        ? unknownColors.length
        : unknownColors.filter((c) => atkDef.colors.includes(c)).length;
      const prob = unknownColors.length > 0 ? matchCount / unknownColors.length : 0;
      if (oppNearWin && prob > 0) {
        isLethalThreat = prob >= 0.5;
        unblockLoss = Math.round(w.avoidLethal * prob);
      } else {
        unblockLoss = Math.round(
          (w.faceUpCallSuccess + 20) * prob + w.revealOppColor * 0.4,
        );
      }
    }
  } else if (pb.kind === 'attack' && pb.targetInstanceId) {
    const target = me.field.find((c) => c.instanceId === pb.targetInstanceId);
    if (target) {
      const tgtPower = getVisibleEffectivePower(me, target, true);
      if (atkPower > tgtPower) {
        unblockLoss = Math.abs(w.loseBattle) + evaluateFieldLiverValue(target, me, true, w) * 0.4;
      } else if (atkPower === tgtPower) {
        unblockLoss = Math.max(0, -w.tradeBattle + 20);
      } else {
        // 返り討ちにできるならブロック不要
        unblockLoss = -100;
      }
    }
  }

  let bestScore = 0; // 0 = ブロックしない基準
  let bestAction: GameAction = {
    type: 'RESPOND_BLOCK',
    playerId: cpuId,
    blockerInstanceId: null,
  };

  // 1) タテ向きブロッカーでのブロックを評価
  const strategy = getChannelAiStrategy(me.channel.id);
  const blockers = me.field.filter(
    (c) =>
      c.orientation === 'vertical' &&
      !c.cantBlockThisTurn &&
      getCardDef(c.cardId).hasBlocker,
  );
  for (const b of blockers) {
    const bPower = getVisibleEffectivePower(me, b, true);
    let battleDelta = 0;
    if (bPower > atkPower) {
      battleDelta = w.winBattle;
    } else if (bPower === atkPower) {
      battleDelta = w.tradeBattle;
    } else {
      battleDelta = w.loseBattle - evaluateFieldLiverValue(b, me, true, w) * 0.25;
    }
    const channelBlockBonus = strategy?.evaluateBlockBonus?.(state, cpuId, b) ?? 0;
    const score =
      unblockLoss + battleDelta + (isLethalThreat ? 500 : 0) + channelBlockBonus;
    if (score > bestScore) {
      bestScore = score;
      bestAction = {
        type: 'RESPOND_BLOCK',
        playerId: cpuId,
        blockerInstanceId: b.instanceId,
      };
    }
  }

  // 2) バトル中止 / 身代わり（cancelWithCardId）を評価
  if (pb.kind === 'attack' && pb.targetInstanceId) {
    const target = me.field.find((c) => c.instanceId === pb.targetInstanceId);
    if (target) {
      const tDef = getCardDef(target.cardId);
      for (const c of me.field) {
        const cDef = getCardDef(c.cardId);
        const isRestGuard =
          c.orientation === 'horizontal' &&
          ((cDef.id === 'NJ-SD02-006' && tDef.name !== 'エクス・アルビオ') ||
            (cDef.id === 'NJ-BP01-006' && tDef.name !== '剣持刀也') ||
            (cDef.id === 'NJ-BP01-076' && tDef.name !== '花籠つばさ'));
        const isRionGuard =
          tDef.id === 'NJ-BP01-015' &&
          !me.usedOncePerTurnIds.includes(target.instanceId) &&
          c.instanceId !== target.instanceId;

        if (isRestGuard || isRionGuard) {
          const sacrificeCost = evaluateFieldLiverValue(c, me, true, w);
          const score = unblockLoss - sacrificeCost;
          if (score > bestScore) {
            bestScore = score;
            bestAction = {
              type: 'RESPOND_BLOCK',
              playerId: cpuId,
              blockerInstanceId: null,
              cancelWithCardId: c.instanceId,
            };
          }
        }
      }
    }
  }

  return bestAction;
}

/** メインフェイズ判断 */
function decideMainPhase(
  state: VisibleGameState,
  cpuId: PlayerId,
  profile: CpuProfile,
  w: CpuWeights,
): GameAction {
  const me = state.players[cpuId];
  const opp = state.players[opponentOf(cpuId)];

  // 現盤面で確定リーサルが成立しているなら余計なプレイで崩さず即アクションフェイズへ
  if (hasGuaranteedLethalOnBoard(state, cpuId)) {
    return { type: 'NEXT_PHASE', playerId: cpuId };
  }

  let bestScore = 0; // 0以下なら NEXT_PHASE
  let bestAction: GameAction = { type: 'NEXT_PHASE', playerId: cpuId };
  const strategy = getChannelAiStrategy(me.channel.id);

  const tryCandidate = (
    action: GameAction,
    baseScore: number,
    cardDef?: CardDefinition,
  ) => {
    const channelBonus =
      strategy?.evaluateMainBonus?.({
        state,
        cpuId,
        me,
        opp,
        action,
        cardDef,
      }) ?? 0;
    let total = baseScore + channelBonus;
    // 有効な起動効果（スコア>0）は情報増加・ノーコスト先行のため、カードプレイより優先して実行する
    if (
      total > 0 &&
      (action.type === 'ACTIVATE_CHANNEL' ||
        action.type === 'ACTIVATE_STAGE' ||
        action.type === 'ACTIVATE_LIVER')
    ) {
      total += 140;
    }
    if (total > bestScore) {
      bestScore = total;
      bestAction = action;
    }
  };

  // 1) チャンネル起動効果（情報増加を優先するため高めに加点）
  if (!me.channelUsedThisTurn && canCardActivateMain(me.channel.id)) {
    const scope = getActivateTargetScope(me.channel.id);
    const targetId = pickBestTarget(scope, me, opp, w);
    if (scope === 'none' || targetId) {
      const hookBonus =
        getCardEffect(me.channel.id)?.evaluateAiBonus?.({
          state,
          playerId: cpuId,
          personality: profile.personality,
          actionKind: 'activate_channel',
          cardDef: me.channel,
          targetInstanceId: targetId,
        }) ?? 0;
      const score =
        40 + estimateGenericEffectBonus(me.channel, me, opp, w) + hookBonus;
      tryCandidate(
        {
          type: 'ACTIVATE_CHANNEL',
          playerId: cpuId,
          targetInstanceId: targetId,
        },
        score,
      );
    }
  }

  // 2) ステージ起動効果
  if (me.stage && !me.stageUsedThisTurn && canCardActivateMain(me.stage.cardId)) {
    const stageDef = getCardDef(me.stage.cardId);
    const scope = getActivateTargetScope(stageDef.id);
    const targetId = pickBestTarget(scope, me, opp, w);
    const needsHandCost = stageDef.text.includes('手札1枚をログに置');
    let costHandId: string | undefined;
    if (needsHandCost && me.hand.length > 0) {
      const sortedHand = [...me.hand]
        .filter((h) => Boolean(h.cardId))
        .sort(
          (a, b) =>
            evaluateCardKeepValue(getCardDef(a.cardId!), me, opp, w) -
            evaluateCardKeepValue(getCardDef(b.cardId!), me, opp, w),
        );
      costHandId = sortedHand[0]?.instanceId;
    }
    if ((scope === 'none' || targetId) && (!needsHandCost || costHandId)) {
      const hookBonus =
        getCardEffect(stageDef.id)?.evaluateAiBonus?.({
          state,
          playerId: cpuId,
          personality: profile.personality,
          actionKind: 'activate_stage',
          cardDef: stageDef,
          targetInstanceId: targetId,
        }) ?? 0;
      const handCostPenalty = needsHandCost ? w.gainHand * 0.7 : 0;
      const score =
        35 +
        estimateGenericEffectBonus(stageDef, me, opp, w) -
        handCostPenalty +
        hookBonus;
      tryCandidate(
        {
          type: 'ACTIVATE_STAGE',
          playerId: cpuId,
          targetInstanceId: targetId,
          costHandId,
        },
        score,
      );
    }
  }

  // 3) 場のライバー起動効果
  for (const liver of me.field) {
    if (me.usedOncePerTurnIds.includes(liver.instanceId)) continue;
    if (!canCardActivateMain(liver.cardId)) continue;
    const def = getCardDef(liver.cardId);
    const scope = getActivateTargetScope(def.id);
    const targetId = pickBestTarget(scope, me, opp, w);
    if (scope !== 'none' && !targetId) continue;

    const hookBonus =
      getCardEffect(def.id)?.evaluateAiBonus?.({
        state,
        playerId: cpuId,
        personality: profile.personality,
        actionKind: 'activate_liver',
        cardDef: def,
        targetInstanceId: targetId,
      }) ?? 0;
    const score = 30 + estimateGenericEffectBonus(def, me, opp, w) + hookBonus;
    tryCandidate(
      {
        type: 'ACTIVATE_LIVER',
        playerId: cpuId,
        instanceId: liver.instanceId,
        targetInstanceId: targetId,
      },
      score,
    );
  }

  // 4) 手札・セットエリアからのカードプレイ
  const playSources: { card: VisibleCardInstance; fromSet: boolean }[] = [];
  for (const h of me.hand) {
    if (h.cardId) playSources.push({ card: h, fromSet: false });
  }
  if (me.setArea?.cardId) {
    playSources.push({ card: me.setArea, fromSet: true });
  }

  const unknownColors = getRemainingUnknownColors(me, opp);
  const faceUpOppColors = new Set<SevenColor>();
  for (const cc of opp.colorLine) {
    if (cc.faceUp && cc.color) faceUpOppColors.add(cc.color);
  }

  for (const { card, fromSet } of playSources) {
    const def = getCardDef(card.cardId!);
    if (!canSatisfyLimitedCondition(def, me.channel)) continue;

    const costPlan = selectBestCostIds(state, cpuId, card, def, me, opp, w);
    if (!costPlan) continue;

    const scope = getPlayTargetScope(def.id);
    const targetId = pickBestTarget(scope, me, opp, w);
    // 対象必須のイベント等で対象が場にない場合はスキップ
    if (scope === 'opp_field' && !targetId && def.type === 'event') continue;

    let score = 0;

    if (def.type === 'liver') {
      const powerScore = (def.power ?? 0) / 80;
      const matchFaceUp = def.colors.some((c) => faceUpOppColors.has(c));
      const matchUnknownCount = def.colors.filter((c) =>
        unknownColors.includes(c),
      ).length;
      // 場のライバーをコストに潰す場合、盤面の頭数は増えていないため展開ボーナスを純増分(1 - paidFieldCount)のみにする
      score += (1 - costPlan.paidFieldCount) * w.deployLiver + powerScore;
      // 盤面のライバー数が少ないときは面を広げる展開を強く優先
      if (me.field.length < 3 && costPlan.paidFieldCount === 0) {
        score += 35;
      }
      if (matchFaceUp) score += w.faceUpCallSuccess * 0.45;
      else score += matchUnknownCount * w.faceDownCallPerColor * 0.35;
      if (def.hasBlocker) score += w.blockerValue;
      if (def.hasSpCall) score += 40;
      score += estimateGenericEffectBonus(def, me, opp, w);
    } else if (def.type === 'stage') {
      // 既にステージ設置済みの場合は張り替え価値を低くする
      score += me.stage ? -40 : 75 + estimateGenericEffectBonus(def, me, opp, w);
    } else if (def.type === 'event') {
      score += 20 + estimateGenericEffectBonus(def, me, opp, w);
    }

    // セットからの発動は手札消費が1枚少なく実質得
    if (fromSet) score += 15;

    // コスト消費ペナルティ
    score -= costPlan.costPenalty;

    // カード固有AI評価フック
    const hookCtx: AiEvalContext = {
      state,
      playerId: cpuId,
      personality: profile.personality,
      actionKind: 'play',
      cardDef: def,
      targetInstanceId: targetId,
    };
    score += getCardEffect(def.id)?.evaluateAiBonus?.(hookCtx) ?? 0;

    tryCandidate(
      {
        type: 'PLAY_CARD',
        playerId: cpuId,
        cardInstanceId: card.instanceId,
        costCardIds: costPlan.costCardIds,
        fromSet,
        targetInstanceId: targetId,
      },
      score,
      def,
    );
  }

  return bestAction;
}

/** アクションフェイズ判断 */
function decideActionPhase(
  state: VisibleGameState,
  cpuId: PlayerId,
  w: CpuWeights,
): GameAction {
  const me = state.players[cpuId];
  const opp = state.players[opponentOf(cpuId)];

  let bestScore = 0; // 0以下なら NEXT_PHASE
  let bestAction: GameAction = { type: 'NEXT_PHASE', playerId: cpuId };

  const readyLivers = me.field.filter((c) => c.orientation === 'vertical');
  if (readyLivers.length === 0) return bestAction;

  const oppBlockers = opp.field.filter(
    (c) =>
      c.orientation === 'vertical' &&
      !c.cantBlockThisTurn &&
      getCardDef(c.cardId).hasBlocker,
  );
  const maxOppBlockerPower = oppBlockers.reduce(
    (mx, c) => Math.max(mx, getVisibleEffectivePower(opp, c, true)),
    0,
  );
  const unknownColors = getRemainingUnknownColors(me, opp);
  const myNeedToWin = Math.max(0, 7 - me.nijiArea.length);

  for (const liver of readyLivers) {
    const def = getCardDef(liver.cardId);
    const myPower = getVisibleEffectivePower(me, liver, false);

    // 1) カラーコール候補を評価
    if (!liver.cantColorCallThisTurn) {
      const canBeBlocked = oppBlockers.length > 0 && !def.hasSpCall;

      for (const cc of opp.colorLine) {
        let score = 0;
        if (cc.faceUp && cc.color) {
          if (!cardMatchesColor(liver, def, cc.color)) {
            // 表向きで色不一致は確実に失敗するため除外
            continue;
          }
          // 表向き確定成功
          if (myNeedToWin === 1 && !canBeBlocked) {
            score = w.winLethal;
          } else {
            score = w.faceUpCallSuccess + (def.hasSpCall ? 35 : 0);
          }
        } else {
          // 裏向きカラーカードへのコール
          const matchCount = liver.allColorsThisTurn
            ? unknownColors.length
            : unknownColors.filter((c) => def.colors.includes(c)).length;
          const prob =
            unknownColors.length > 0 ? matchCount / unknownColors.length : 0;
          if (prob <= 0) continue;

          if (myNeedToWin === 1 && prob >= 0.99 && !canBeBlocked) {
            score = w.winLethal;
          } else if (prob >= 0.99) {
            // 未公開色が実質確定している場合は表向き確定コールと同等評価
            score = w.faceUpCallSuccess + (def.hasSpCall ? 35 : 0);
          } else {
            // 期待値ベース＋多色補正＋めくり情報（二重カウントを防ぎ、確定表向きコールを上回らないよう上限設定）
            const expectedHit = w.faceUpCallSuccess * prob * 0.85;
            const multiColorBonus = matchCount * w.faceDownCallPerColor * 0.25;
            const revealInfoBonus = w.revealOppColor * 0.3;
            score = Math.min(
              w.faceUpCallSuccess - 10,
              expectedHit + multiColorBonus + revealInfoBonus,
            );
          }
        }

        // 相手のブロッカーに止められて一方負けするリスクを差し引く
        if (canBeBlocked) {
          if (myPower < maxOppBlockerPower) {
            score += w.loseBattle * 0.6;
          } else if (myPower === maxOppBlockerPower) {
            score += w.tradeBattle * 0.5;
          } else {
            // ブロッカーを返り討ちにできるならむしろプラス
            score += w.winBattle * 0.3;
          }
        }

        // ブロッカー持ちの自ライバーをヨコにする防御低下コスト
        if (def.hasBlocker && opp.nijiArea.length >= 4 && score < w.winLethal) {
          score -= w.blockerValue * 0.5;
        }

        const callAction: GameAction = {
          type: 'COLOR_CALL',
          playerId: cpuId,
          callerId: liver.instanceId,
          targetColorCardId: cc.id,
        };
        const channelActionBonus =
          getChannelAiStrategy(me.channel.id)?.evaluateActionBonus?.({
            state,
            cpuId,
            me,
            opp,
            action: callAction,
            cardDef: def,
          }) ?? 0;
        score += channelActionBonus;

        if (score > bestScore) {
          bestScore = score;
          bestAction = callAction;
        }
      }
    }

    // 2) アタック候補を評価（相手のヨコ向きライバー）
    if (!liver.cantAttackThisTurn) {
      const oppRested = opp.field.filter((c) => c.orientation === 'horizontal');
      for (const target of oppRested) {
        const tgtPower = getVisibleEffectivePower(opp, target, true);
        let score = 0;
        if (myPower > tgtPower) {
          score =
            w.winBattle +
            evaluateFieldLiverValue(target, opp, true, w) * 0.3;
          // オーバーキル軽減：必要十分なパワーの味方からバトルに回す
          const overkillPenalty = Math.min(15, (myPower - tgtPower) / 400);
          score -= overkillPenalty;
        } else if (myPower === tgtPower) {
          score =
            w.tradeBattle +
            (evaluateFieldLiverValue(target, opp, true, w) -
              evaluateFieldLiverValue(liver, me, false, w)) *
              0.3;
        } else {
          score = w.loseBattle;
        }

        // 役割分担：表向きカラーに確定一致するライバーをバトルに消費する機会損失を差し引く
        if (canGuaranteedFaceUpCall(liver, opp)) {
          const matchedColors = opp.colorLine
            .filter(
              (cc) =>
                cc.faceUp &&
                cc.color !== null &&
                cardMatchesColor(liver, def, cc.color),
            )
            .map((cc) => cc.color!);
          const hasBackupCaller = readyLivers.some((other) => {
            if (other.instanceId === liver.instanceId || other.cantColorCallThisTurn) {
              return false;
            }
            const oDef = getCardDef(other.cardId);
            return matchedColors.some((col) => cardMatchesColor(other, oDef, col));
          });
          if (!hasBackupCaller) {
            score -= 55;
          } else {
            const hasNonCallerAttacker = readyLivers.some((other) => {
              if (other.instanceId === liver.instanceId || other.cantAttackThisTurn) {
                return false;
              }
              return (
                !canGuaranteedFaceUpCall(other, opp) &&
                getVisibleEffectivePower(me, other, false) > tgtPower
              );
            });
            if (hasNonCallerAttacker) {
              score -= 30;
            }
          }
        }

        // ブロッカー持ちの自ライバーをヨコにする防御低下コスト
        if (def.hasBlocker && opp.nijiArea.length >= 4) {
          score -= w.blockerValue * 0.4;
        }

        const atkAction: GameAction = {
          type: 'ATTACK',
          playerId: cpuId,
          attackerId: liver.instanceId,
          targetId: target.instanceId,
        };
        const channelActionBonus =
          getChannelAiStrategy(me.channel.id)?.evaluateActionBonus?.({
            state,
            cpuId,
            me,
            opp,
            action: atkAction,
            cardDef: def,
          }) ?? 0;
        score += channelActionBonus;

        if (score > bestScore) {
          bestScore = score;
          bestAction = atkAction;
        }
      }
    }
  }

  return bestAction;
}

/** セットフェイズ判断 */
function decideSetPhase(
  state: VisibleGameState,
  cpuId: PlayerId,
  profile: CpuProfile,
  w: CpuWeights,
): GameAction {
  const me = state.players[cpuId];
  const opp = state.players[opponentOf(cpuId)];

  if (me.hand.length === 0) {
    return { type: 'SKIP_SET', playerId: cpuId };
  }

  // 1) 補充ドロー増加ボーナス（スタートフェイズ5枚補充ルールに基づく）
  // 手札1〜4枚なら1枚セットすることで次ターン開始時のドローが純粋に+1枚増える
  let baseDrawBonus = 0;
  if (me.hand.length <= 4) {
    baseDrawBonus = w.gainHand;
  } else {
    baseDrawBonus = profile.personality === 'aggro' ? -15 : -10;
  }

  // 山札切れ警戒時は追加ドローが裏目に出るため強く抑止
  if (me.deckCount <= 6 && me.nijiArea.length <= opp.nijiArea.length) {
    baseDrawBonus -= 150;
  }

  // 既にセットエリアにカードがある場合は上書きでログに落ちる損失を差し引く
  const overwriteLoss =
    me.setArea?.cardId
      ? evaluateCardKeepValue(getCardDef(me.setArea.cardId), me, opp, w)
      : 0;

  const strategy = getChannelAiStrategy(me.channel.id);

  let bestScore = 0; // 0以下なら SKIP_SET
  let bestId: string | null = null;

  for (const h of me.hand) {
    if (!h.cardId) continue;
    const def = getCardDef(h.cardId);

    // 2) セット適性スコア（プレイしたいカードを高く、コスト要員はマイナス）
    let fitScore = 0;
    if (!canSatisfyLimitedCondition(def, me.channel)) {
      fitScore = -100;
    } else if (def.type === 'stage') {
      fitScore = me.stage ? -100 : 45;
    } else if (def.type === 'event') {
      fitScore = 35;
    } else if (def.type === 'liver') {
      if (def.level >= 2) {
        fitScore =
          25 +
          Math.min(15, (def.power ?? 0) / 800) +
          (def.hasBlocker || def.hasSpCall ? 10 : 0);
      } else {
        fitScore = 10;
      }
    }

    const channelSetBonus =
      strategy?.evaluateSetBonus?.({
        state,
        cpuId,
        me,
        opp,
        card: h,
        cardDef: def,
      }) ?? 0;

    const totalScore = baseDrawBonus + fitScore + channelSetBonus - overwriteLoss;
    if (totalScore > bestScore) {
      bestScore = totalScore;
      bestId = h.instanceId;
    }
  }

  if (bestId) {
    return { type: 'SET_CARD', playerId: cpuId, cardInstanceId: bestId };
  }
  return { type: 'SKIP_SET', playerId: cpuId };
}

/**
 * メインエントリポイント：秘匿情報をマスクした VisibleGameState から最適な GameAction を1つ返す
 */
export function decideCpuAction(
  state: VisibleGameState,
  profileOrPersonality: CpuPersonality | CpuProfile = 'aggro',
): GameAction {
  const profile =
    typeof profileOrPersonality === 'string'
      ? CPU_PROFILES[profileOrPersonality]
      : profileOrPersonality;
  const cpuId = state.viewer;
  const w = getAdjustedWeights(state, cpuId, profile);

  if (state.pendingChoice && state.pendingChoice.playerId === cpuId) {
    return decidePendingChoice(state, cpuId, state.pendingChoice, w);
  }

  if (state.pendingBlock && state.pendingBlock.defenderPlayerId === cpuId) {
    return decidePendingBlock(state, cpuId, state.pendingBlock, w);
  }

  if (state.phase === 'mulligan' && !state.players[cpuId].mulliganDone) {
    return decideMulligan(state, cpuId);
  }

  if (state.phase === 'main') {
    return decideMainPhase(state, cpuId, profile, w);
  }

  if (state.phase === 'action') {
    return decideActionPhase(state, cpuId, w);
  }

  if (state.phase === 'set') {
    return decideSetPhase(state, cpuId, profile, w);
  }

  return { type: 'NEXT_PHASE', playerId: cpuId };
}

/**
 * フェイルセーフ：applyAction が失敗した際や1ターン行動上限到達時の安全なフォールバックアクション
 */
export function getFallbackCpuAction(state: VisibleGameState): GameAction | null {
  if (state.phase === 'gameover') return null;
  const cpuId = state.viewer;

  if (state.pendingChoice && state.pendingChoice.playerId === cpuId) {
    const ch = state.pendingChoice;
    if (ch.kind === 'order_cards') {
      const isTopOrBottom =
        ch.continuation.type === 'order_to_deck' &&
        ch.continuation.position === 'top_or_bottom';
      const ids = ch.cards.map((c) => c.instanceId);
      return {
        type: 'RESOLVE_CHOICE',
        playerId: cpuId,
        selectedIds: isTopOrBottom ? ['BOTTOM', ...ids] : ids,
      };
    }
    if (ch.kind === 'confirm') {
      return { type: 'RESOLVE_CHOICE', playerId: cpuId, selectedIds: [] };
    }
    if (ch.kind === 'pick_multiple') {
      const minSel = ch.minSelect ?? (ch.canSkip ? 0 : 1);
      const ids = (ch.eligibleIds ?? ch.cards.map((c) => c.instanceId)).slice(
        0,
        minSel,
      );
      return {
        type: 'RESOLVE_CHOICE',
        playerId: cpuId,
        selectedIds: ids,
      };
    }
    if (ch.canSkip) {
      return { type: 'RESOLVE_CHOICE', playerId: cpuId, selectedIds: [] };
    }
    const firstId = ch.eligibleIds?.[0] ?? ch.cards[0]?.instanceId;
    return {
      type: 'RESOLVE_CHOICE',
      playerId: cpuId,
      selectedIds: firstId ? [firstId] : [],
    };
  }

  if (state.pendingBlock && state.pendingBlock.defenderPlayerId === cpuId) {
    return {
      type: 'RESPOND_BLOCK',
      playerId: cpuId,
      blockerInstanceId: null,
    };
  }

  if (state.phase === 'mulligan' && !state.players[cpuId].mulliganDone) {
    return { type: 'MULLIGAN', playerId: cpuId, redraw: false };
  }

  if (state.activePlayer !== cpuId) return null;

  if (state.phase === 'set') {
    return { type: 'SKIP_SET', playerId: cpuId };
  }

  return { type: 'NEXT_PHASE', playerId: cpuId };
}

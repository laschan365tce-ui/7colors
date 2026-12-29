import { CARD_DATABASE } from '../starterCards.ts';
import type { CardDefinition } from '../types.ts';
import { BP01_EFFECTS } from './bp01Effects.ts';
import {
  buildDeclarativeEffectHandler,
  hasDeclarativeActions,
} from './declarativeEngine.ts';
import { SD_EFFECTS } from './sdEffects.ts';
import type { CardEffectHandler, TargetScope } from './types.ts';

export type {
  AiEvalContext,
  CardEffectHandler,
  CpuPersonalityType,
  EffectContext,
  TargetScope,
} from './types.ts';

export const EFFECT_REGISTRY: Record<string, CardEffectHandler> = {
  ...SD_EFFECTS,
  ...BP01_EFFECTS,
};

// 公式カードのうち gameEngine.ts 側に専用効果実装があり、自動生成の宣言的アクションを二重実行させないID
const ENGINE_DIRECT_EFFECT_IDS = new Set<string>([
  'NJ-BP01-019', // でびでび・でびる (効果ログ送り時)
  'NJ-BP01-045', // 早瀬走 (カラーコール成功時・任意コスト+同#)
  'NJ-BP01-068', // 篠宮ゆの (カラーコール成功時・ターン1回 他#学園タテ)
  'NJ-BP01-072', // 城瀬いすみ (カラーコール成功時・ターン1回 相手カラー2枚表)
  'NJ-BP01-101', // 倉持めると (常在・自Lv3以上#特異性で+2000)
  'NJ-BP01-106', // 獅子堂あかり (相手ターン中ヨコなら他#特異性+1000)
  'NJ-SD04-005', // 加賀美ハヤト (カラーコール成功時・全表条件+同#タテ)
]);

export function getCardEffect(cardId: string): CardEffectHandler | undefined {
  const def = CARD_DATABASE[cardId];
  // カスタム編集で宣言的アクションが設定されたカードは宣言的エンジンを優先
  if (def?.source === 'custom' && hasDeclarativeActions(def)) {
    return buildDeclarativeEffectHandler(def);
  }
  if (EFFECT_REGISTRY[cardId]) {
    return EFFECT_REGISTRY[cardId];
  }
  if (ENGINE_DIRECT_EFFECT_IDS.has(cardId)) {
    return undefined;
  }
  if (def && hasDeclarativeActions(def)) {
    return buildDeclarativeEffectHandler(def);
  }
  return undefined;
}

export function getPlayTargetScope(cardId: string): TargetScope {
  return getCardEffect(cardId)?.playTargetScope ?? 'none';
}

export function canCardActivateMain(cardId: string): boolean {
  return Boolean(getCardEffect(cardId)?.hasActivateMain);
}

export function getActivateMainLabel(cardId: string, fallback: string): string {
  return getCardEffect(cardId)?.activateLabel ?? fallback;
}

export function getActivateTargetScope(cardId: string): TargetScope {
  return getCardEffect(cardId)?.activateTargetScope ?? 'none';
}

export function getFieldCardCostValue(
  playingDef: CardDefinition,
  fieldCardDef: CardDefinition,
): number {
  const fn = getCardEffect(fieldCardDef.id)?.costValueFor;
  return fn ? fn(playingDef, fieldCardDef) : 1;
}

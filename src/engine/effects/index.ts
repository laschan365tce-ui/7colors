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

export function getCardEffect(cardId: string): CardEffectHandler | undefined {
  const def = CARD_DATABASE[cardId];
  // カスタム編集で宣言的アクションが設定されたカードは宣言的エンジンを優先
  if (def?.source === 'custom' && hasDeclarativeActions(def)) {
    return buildDeclarativeEffectHandler(def);
  }
  if (EFFECT_REGISTRY[cardId]) {
    return EFFECT_REGISTRY[cardId];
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

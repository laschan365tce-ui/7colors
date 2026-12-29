import type { CardClass, CardVariant, SevenColor } from './types.ts';

export type AbilityTiming =
  | 'on_play'
  | 'activate_main'
  | 'trigger'
  | 'on_color_call'
  | 'on_battle_win'
  | 'on_battle_lose'
  | 'on_stand'
  | 'on_turn_end'
  | 'on_main_start'
  | 'on_my_turn'
  | 'on_opp_turn'
  | 'on_sent_to_log'
  | 'on_attacked'
  | 'continuous'
  | 'event'
  | 'other';

export const ABILITY_TIMING_LABELS: Record<AbilityTiming, string> = {
  on_play: '登場時',
  activate_main: '起動メイン',
  trigger: 'トリガー',
  on_color_call: 'カラーコール時',
  on_battle_win: 'バトル勝利/攻撃時',
  on_battle_lose: 'バトル敗北時',
  on_stand: 'タテになった時',
  on_turn_end: 'ターン終了時',
  on_main_start: 'メイン開始時',
  on_my_turn: '自分ターン中',
  on_opp_turn: '相手ターン中',
  on_sent_to_log: 'ログに置かれた時',
  on_attacked: '攻撃された時/防御',
  continuous: '常在',
  event: 'イベント',
  other: 'その他',
};

export type AbilityKeyword = 'blocker' | 'sp_call';

export const ABILITY_KEYWORD_LABELS: Record<AbilityKeyword, string> = {
  blocker: 'ブロッカー',
  sp_call: 'SPコール',
};

export type AbilityCategory =
  | 'draw'
  | 'deck_search'
  | 'log_recycle'
  | 'power_mod'
  | 'orientation_control'
  | 'color_control'
  | 'removal'
  | 'summon'
  | 'defense'
  | 'under_card';

export const ABILITY_CATEGORY_LABELS: Record<AbilityCategory, string> = {
  draw: 'ドロー',
  deck_search: 'デッキサーチ/確認',
  log_recycle: 'ログ回収/蘇生',
  power_mod: 'パワー増減',
  orientation_control: 'タテ/ヨコ/フリーズ',
  color_control: 'カラー操作',
  removal: '除去/バウンス',
  summon: '効果登場/展開',
  defense: '防御/中止/身代わり',
  under_card: 'カードの下に置く',
};

export interface CardDeckRules {
  upperLimit: number;
  limitedSameTag: boolean;
  limitedTag: string | null;
}

export type CompareOp = '>=' | '<=' | '==' | '>' | '<';

export type CardZone = 'field' | 'hand' | 'log' | 'deck' | 'set_area';

export type CardFilterLeaf =
  | { field: 'owner'; value: 'self' | 'opp' }
  | { field: 'zone'; value: CardZone }
  | { field: 'type'; value: 'liver' | 'event' | 'stage' | 'channel' }
  | { field: 'tag'; value: string }
  | { field: 'name'; value: string }
  | { field: 'level'; op: CompareOp; value: number }
  | { field: 'power'; op: CompareOp; value: number }
  | { field: 'orientation'; value: 'vertical' | 'horizontal' }
  | { field: 'color'; value: SevenColor }
  | { field: 'is_self'; value: boolean }
  | { field: 'same_tag_as_self'; value: boolean };

export type CardFilterExpr =
  | { logic: 'AND' | 'OR'; children: CardFilterExpr[] }
  | { logic: 'NOT'; child: CardFilterExpr }
  | CardFilterLeaf;

export type UnderCardTarget = 'self' | 'stage' | 'channel';

export type ConditionLeaf =
  | { kind: 'niji_area_count'; owner: 'self' | 'opp'; op: CompareOp; value: number }
  | { kind: 'hand_count'; owner: 'self' | 'opp'; op: CompareOp; value: number }
  | { kind: 'field_count'; owner: 'self' | 'opp'; op: CompareOp; value: number }
  | { kind: 'log_count'; owner: 'self' | 'opp'; op: CompareOp; value: number }
  | { kind: 'face_up_color_count'; owner: 'self' | 'opp'; op: CompareOp; value: number }
  | { kind: 'all_colors_face_up'; owner: 'self' | 'opp' }
  | { kind: 'has_set_card'; owner: 'self' | 'opp' }
  | {
      kind: 'under_card_count';
      owner: 'self' | 'opp';
      target: UnderCardTarget;
      op: CompareOp;
      value: number;
    }
  | { kind: 'exists_card'; filter: CardFilterExpr };

export type ConditionExpr =
  | { logic: 'AND' | 'OR'; children: ConditionExpr[] }
  | { logic: 'NOT'; child: ConditionExpr }
  | ConditionLeaf;

export type AbilityCost =
  | { kind: 'none' }
  | { kind: 'discard_hand'; count: number }
  | { kind: 'rest_field'; filter?: CardFilterExpr }
  | { kind: 'send_self_to_log' }
  | { kind: 'send_field_to_log'; filter?: CardFilterExpr }
  | { kind: 'return_self_to_hand' }
  | { kind: 'return_set_to_hand' }
  | { kind: 'reveal_own_color'; count: number }
  | { kind: 'mill_deck'; count: number };

export type EffectAction =
  | { type: 'draw'; target: 'self' | 'opp'; count: number }
  | { type: 'draw_to_hand_size'; target: 'self' | 'opp'; handSize: number }
  | {
      type: 'stack_under_and_trigger';
      source: 'deck_top' | 'hand';
      destination: UnderCardTarget;
      count: number;
      onPlaceActions?: EffectAction[];
      threshold?: number;
      onReachClearTo?: 'deck_bottom' | 'log';
      includeSelfOnClear?: boolean;
      thenActions?: EffectAction[];
    }
  | { type: 'mill'; target: 'self' | 'opp'; count: number }
  | {
      type: 'reveal_color';
      target: 'self' | 'opp' | 'both';
      count: number;
      upTo?: boolean;
    }
  | {
      type: 'search_top_to_hand';
      count: number;
      filter?: CardFilterExpr;
      upTo?: boolean;
    }
  | {
      type: 'search_top_summon';
      count: number;
      orientation: 'vertical' | 'horizontal';
      filter?: CardFilterExpr;
      upTo?: boolean;
    }
  | { type: 'search_deck_to_hand'; filter?: CardFilterExpr; upTo?: boolean }
  | {
      type: 'power_mod';
      amount: number;
      scope: 'pick_one' | 'all' | 'self';
      count?: number;
      upTo?: boolean;
      filter?: CardFilterExpr;
    }
  | {
      type: 'power_mod_conditional';
      amount: number;
      basePowerThreshold: number;
      altAmount: number;
      filter?: CardFilterExpr;
    }
  | {
      type: 'set_orientation';
      orientation: 'vertical' | 'horizontal';
      scope: 'pick_one' | 'all';
      count?: number;
      upTo?: boolean;
      filter?: CardFilterExpr;
    }
  | {
      type: 'freeze';
      scope: 'pick_one' | 'all';
      count?: number;
      upTo?: boolean;
      filter?: CardFilterExpr;
    }
  | {
      type: 'cant_color_call';
      scope: 'pick_one' | 'all';
      count?: number;
      upTo?: boolean;
      filter?: CardFilterExpr;
    }
  | {
      type: 'cant_attack';
      scope: 'pick_one' | 'all';
      count?: number;
      upTo?: boolean;
      filter?: CardFilterExpr;
    }
  | {
      type: 'cant_block';
      scope: 'pick_one' | 'all';
      count?: number;
      upTo?: boolean;
      filter?: CardFilterExpr;
    }
  | {
      type: 'grant_all_colors';
      scope: 'pick_one' | 'all' | 'self';
      count?: number;
      upTo?: boolean;
      filter?: CardFilterExpr;
    }
  | { type: 'sp_call_hidden' }
  | {
      type: 'send_to_log';
      scope: 'pick_one' | 'all';
      count?: number;
      upTo?: boolean;
      filter?: CardFilterExpr;
    }
  | {
      type: 'return_to_hand';
      scope: 'pick_one' | 'all';
      count?: number;
      upTo?: boolean;
      filter?: CardFilterExpr;
    }
  | {
      type: 'summon_from_zone';
      zone: 'hand' | 'log' | 'deck';
      orientation: 'vertical' | 'horizontal';
      count?: number;
      filter?: CardFilterExpr;
      optional?: boolean;
      upTo?: boolean;
    }
  | {
      type: 'play_stage_from_zone';
      zone: 'hand' | 'log';
      filter?: CardFilterExpr;
      optional?: boolean;
      upTo?: boolean;
    }
  | {
      type: 'play_event_from_log';
      filter?: CardFilterExpr;
      optional?: boolean;
      upTo?: boolean;
    }
  | {
      type: 'place_in_set_area';
      zone: 'hand' | 'log' | 'deck_top';
      count?: number;
      filter?: CardFilterExpr;
      optional?: boolean;
      upTo?: boolean;
    }
  | { type: 'return_set_to_hand' }
  | {
      type: 'recycle_log_to_hand';
      filter?: CardFilterExpr;
      optional?: boolean;
      upTo?: boolean;
    }
  | {
      type: 'reveal_top_and_branch';
      count: number;
      shuffleBefore?: boolean;
      returnTo: 'bottom' | 'top' | 'log';
      check: 'all_same_level' | 'all_level_eq' | 'any_not_level_eq' | 'matches_filter';
      checkValue?: number;
      checkFilter?: CardFilterExpr;
      thenActions: EffectAction[];
      elseActions?: EffectAction[];
    }
  | { type: 'play_revealed_event' }
  | {
      type: 'cancel_battle' | 'cancel_attack' | 'cancel_color_call';
      triggerTargetFilter?: CardFilterExpr;
      requireSelfHorizontal?: boolean;
    }
  | {
      type: 'conditional_branch';
      condition: ConditionExpr;
      thenActions: EffectAction[];
      elseActions?: EffectAction[];
    }
  | {
      type: 'send_to_set_area';
      scope: 'pick_one' | 'all';
      count?: number;
      upTo?: boolean;
      filter?: CardFilterExpr;
    }
  | {
      type: 'reorder_top_deck';
      count: number;
      position: 'top' | 'bottom' | 'top_or_bottom';
    }
  | {
      type: 'split_top_deck';
      count: number;
      handCount: number;
      secondDest: 'log' | 'top' | 'bottom';
      restDest: 'top' | 'bottom' | 'log';
    }
  | {
      type: 'reveal_color_and_branch';
      target: 'opp' | 'self';
      matchMode: 'self_colors' | 'declare_color';
      thenActions: EffectAction[];
      elseActions?: EffectAction[];
    }
  | {
      type: 'cost_value_override';
      value: number;
      playingCardFilter?: CardFilterExpr;
    }
  | {
      type: 'deck_level_override';
      level: number;
    }
  | {
      type: 'revive_lost_liver';
      orientation: 'vertical' | 'horizontal';
      loserFilter?: CardFilterExpr;
      opponentTurnOnly?: boolean;
    }
  | {
      type: 'stack_lost_liver_under';
      destination: UnderCardTarget;
      loserFilter?: CardFilterExpr;
      opponentTurnOnly?: boolean;
      threshold?: number;
      onReachClearTo?: 'deck_bottom' | 'log';
      includeSelfOnClear?: boolean;
      thenActions?: EffectAction[];
    };

export interface CardAbility {
  id: string;
  blockIndex: number;
  timing: AbilityTiming;
  oncePerTurn: boolean;
  triggerColors?: string[];
  keywords: AbilityKeyword[];
  categories: AbilityCategory[];
  /** 発動条件（AND / OR / NOT ツリー） */
  condition?: ConditionExpr | null;
  /** 起動コスト等 */
  cost?: AbilityCost | null;
  /** アクション共通のデフォルト対象フィルタ（個別アクションの filter が優先） */
  targetFilter?: CardFilterExpr | null;
  /** 宣言的アクション列（1つ以上あればコード不要で自動実行） */
  actions?: EffectAction[];
}

export interface CardRecord {
  cardNumber: string;
  setCode: string;
  product: string;
  rarity: string;
  type: 'CHANNEL' | 'LIVER' | 'EVENT' | 'STAGE';
  name: string;
  cardClass: CardClass;
  cardClasses?: CardClass[];
  level: number | null;
  power: number | null;
  colors: string[];
  triggerColors: string[];
  tags: string[];
  text: string;
  flavorText?: string;
  illustrator: string | null;
  deckRules: CardDeckRules;
  abilities: CardAbility[];
  variants?: CardVariant[];
  source: 'official' | 'custom';
  imageExt?: string;
  updatedAt?: string;
  deleted?: boolean;
}

export type EffectImplStatus = 'implemented' | 'vanilla' | 'unimplemented';

export function deriveSetCode(cardNumber: string): string {
  const m = cardNumber.trim().match(/^NJ-([A-Z0-9]+)-/i);
  if (m?.[1]) return m[1].toUpperCase();
  const parts = cardNumber.trim().split('-');
  if (parts.length >= 2 && parts[1]) return parts[1].toUpperCase();
  return 'CUSTOM';
}

export function parseTriggerColorsFromBlock(blockText: string): string[] {
  const m = blockText.match(/【?トリガー[：:]\s*([ROYGBIV\s・,、]+)】?/);
  if (!m?.[1]) return [];
  return Array.from(new Set(m[1].match(/[ROYGBIV]/g) ?? []));
}

export function parseDeckRules(
  text: string,
  rarity: string,
  upperLimitOverride?: number | null,
): CardDeckRules {
  const isIrisOne = rarity.trim().toUpperCase().startsWith('IO');
  const upperLimit =
    typeof upperLimitOverride === 'number' && upperLimitOverride > 0
      ? upperLimitOverride
      : isIrisOne
        ? 1
        : 4;
  const limitedSameTag = text.includes('限定:同じ#') || text.includes('限定：同じ#');
  const tagMatch = text.match(/【限定[：:]\s*(#[^】\s]+)】/);
  const limitedTag = tagMatch?.[1] ?? null;
  return {
    upperLimit,
    limitedSameTag,
    limitedTag,
  };
}

function detectTiming(block: string, cardType: string): AbilityTiming {
  if (/【?トリガー[：:]/.test(block)) return 'trigger';
  if (block.includes('【起動メイン】')) return 'activate_main';
  if (block.includes('【登場時】')) return 'on_play';
  if (block.includes('攻撃かカラーコールを中止し、このカードとバトルする')) {
    return 'on_attacked';
  }
  if (block.includes('【カラーコール成功時】') || block.includes('カラーコールした時') || block.includes('カラーコールに成功した時')) {
    return 'on_color_call';
  }
  if (block.includes('【バトル勝利時】') || block.includes('バトルに勝利した時') || block.includes('攻撃した時')) {
    return 'on_battle_win';
  }
  if (block.includes('【タテになった時】') || block.includes('タテになった時')) {
    return 'on_stand';
  }
  if (block.includes('【自分のターン終了時】') || block.includes('ターン終了時')) {
    return 'on_turn_end';
  }
  if (block.includes('【自分のメインフェイズ開始時】') || block.includes('メインフェイズ開始時')) {
    return 'on_main_start';
  }
  if (block.includes('バトルによってログに置かれた時')) {
    return 'on_battle_lose';
  }
  if (block.includes('ログに置かれた時') || block.includes('ログに置かれる')) {
    return 'on_sent_to_log';
  }
  if (block.includes('攻撃された時') || block.includes('中止する')) {
    return 'on_attacked';
  }
  if (block.includes('【相手のターン中】') || block.includes('相手のターン中')) {
    return 'on_opp_turn';
  }
  if (block.includes('【自分のターン中】') || block.includes('自分のターン中')) {
    return 'on_my_turn';
  }
  if (cardType.toUpperCase() === 'EVENT') {
    return 'event';
  }
  return 'continuous';
}

function detectKeywords(block: string): AbilityKeyword[] {
  const out: AbilityKeyword[] = [];
  if (block.includes('攻撃かカラーコールを中止し、このカードとバトルする')) {
    out.push('blocker');
  }
  if (block.includes('このカードでSPコールする')) {
    out.push('sp_call');
  }
  return out;
}

function detectCategories(block: string): AbilityCategory[] {
  const cats: AbilityCategory[] = [];
  if (block.includes('引く')) cats.push('draw');
  if (block.includes('デッキの上から') || block.includes('デッキを見て')) {
    cats.push('deck_search');
  }
  if (block.includes('自分のログの') || block.includes('自分のログから')) {
    cats.push('log_recycle');
  }
  if (/パワー.*[+-]\d|パワーを.*分\+/.test(block)) {
    cats.push('power_mod');
  }
  if (block.includes('タテに') || block.includes('ヨコに') || block.includes('タテにならない')) {
    cats.push('orientation_control');
  }
  if (block.includes('カラーカード')) {
    cats.push('color_control');
  }
  if (
    (block.includes('相手のライバー') || block.includes('相手のパワー') || block.includes('相手のヨコの')) &&
    (block.includes('ログに置') || block.includes('手札に戻'))
  ) {
    cats.push('removal');
  }
  if (block.includes('登場させ')) {
    cats.push('summon');
  }
  if (
    block.includes('【ブロッカー】') ||
    block.includes('中止する') ||
    block.includes('代わりに') ||
    block.includes('攻撃かカラーコールを中止し')
  ) {
    cats.push('defense');
  }
  if (block.includes('このカードの下に置') || block.includes('このカードの下のカード')) {
    cats.push('under_card');
  }
  return cats;
}

/**
 * カードテキスト原文から「■」ブロック単位で abilities[] を自動解析する
 */
export function parseCardAbilitiesFromText(
  text: string,
  cardType: string,
): CardAbility[] {
  const trimmed = (text ?? '').trim();
  if (!trimmed) return [];

  // 先頭の【限定:...】行のみを除去した残りを解析対象にする
  const withoutLimitOnly = trimmed
    .replace(/^【限定[：:][^】]+】\s*/g, '')
    .trim();
  if (!withoutLimitOnly) return [];

  let blocks: string[];
  if (withoutLimitOnly.includes('■')) {
    blocks = withoutLimitOnly
      .split('■')
      .map((b) => b.trim())
      .filter(Boolean);
  } else {
    blocks = [withoutLimitOnly];
  }

  return blocks.map((block, index) => {
    const timing = detectTiming(block, cardType);
    const oncePerTurn = block.includes('【ターン1回】') || block.includes('各ターン中、初めて') || block.includes('ターン中、初めて');
    const triggerColors =
      timing === 'trigger' ? parseTriggerColorsFromBlock(block) : undefined;
    const keywords = detectKeywords(block);
    const categories = detectCategories(block);
    return {
      id: `ab${index + 1}`,
      blockIndex: index,
      timing,
      oncePerTurn,
      ...(triggerColors && triggerColors.length > 0 ? { triggerColors } : {}),
      keywords,
      categories,
    };
  });
}

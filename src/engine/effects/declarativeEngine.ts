import type {
  AbilityCost,
  CardAbility,
  CardFilterExpr,
  CardZone,
  CompareOp,
  ConditionExpr,
  EffectAction,
} from '../cardAbilities.ts';
import { getCardDef } from '../starterCards.ts';
import type {
  CardDefinition,
  CardInstance,
  PlayerId,
  PlayerState,
} from '../types.ts';
import type { CardEffectHandler, EffectContext } from './types.ts';

function compareNumber(actual: number, op: CompareOp, expected: number): boolean {
  switch (op) {
    case '>=':
      return actual >= expected;
    case '<=':
      return actual <= expected;
    case '==':
      return actual === expected;
    case '>':
      return actual > expected;
    case '<':
      return actual < expected;
  }
}

export function matchesCardFilter(
  expr: CardFilterExpr | null | undefined,
  card: CardInstance,
  zone: CardZone,
  ownerId: PlayerId,
  meId: PlayerId,
  selfInstanceId?: string,
  selfDef?: CardDefinition,
): boolean {
  if (!expr) return true;
  if ('logic' in expr) {
    if (expr.logic === 'NOT') {
      return !matchesCardFilter(
        expr.child,
        card,
        zone,
        ownerId,
        meId,
        selfInstanceId,
        selfDef,
      );
    }
    if (expr.children.length === 0) return true;
    if (expr.logic === 'AND') {
      return expr.children.every((c) =>
        matchesCardFilter(c, card, zone, ownerId, meId, selfInstanceId, selfDef),
      );
    }
    return expr.children.some((c) =>
      matchesCardFilter(c, card, zone, ownerId, meId, selfInstanceId, selfDef),
    );
  }

  const def = getCardDef(card.cardId);
  switch (expr.field) {
    case 'owner':
      return expr.value === 'self' ? ownerId === meId : ownerId !== meId;
    case 'zone':
      return zone === expr.value;
    case 'type':
      return def.type === expr.value;
    case 'tag':
      return def.tags.includes(expr.value);
    case 'name':
      return def.name === expr.value;
    case 'level':
      return compareNumber(def.level, expr.op, expr.value);
    case 'power':
      return def.power !== undefined && compareNumber(def.power, expr.op, expr.value);
    case 'orientation':
      return card.orientation === expr.value;
    case 'color':
      return def.colors.includes(expr.value);
    case 'is_self':
      return expr.value
        ? card.instanceId === selfInstanceId
        : card.instanceId !== selfInstanceId;
    case 'same_tag_as_self': {
      if (!selfDef) return false;
      const shared = selfDef.tags.some((t) => def.tags.includes(t));
      return expr.value ? shared : !shared;
    }
  }
}

function collectZoneCards(
  player: PlayerState,
  zone: CardZone,
): CardInstance[] {
  switch (zone) {
    case 'field':
      return player.field;
    case 'hand':
      return player.hand;
    case 'log':
      return player.log;
    case 'deck':
      return player.deck;
    case 'set_area':
      return player.setArea ? [player.setArea] : [];
  }
}

export function evaluateCondition(
  expr: ConditionExpr | null | undefined,
  me: PlayerState,
  opp: PlayerState,
  selfInstanceId?: string,
): boolean {
  if (!expr) return true;
  if ('logic' in expr) {
    if (expr.logic === 'NOT') {
      return !evaluateCondition(expr.child, me, opp, selfInstanceId);
    }
    if (expr.children.length === 0) return true;
    if (expr.logic === 'AND') {
      return expr.children.every((c) =>
        evaluateCondition(c, me, opp, selfInstanceId),
      );
    }
    return expr.children.some((c) =>
      evaluateCondition(c, me, opp, selfInstanceId),
    );
  }

  switch (expr.kind) {
    case 'niji_area_count': {
      const p = expr.owner === 'self' ? me : opp;
      return compareNumber(p.nijiArea.length, expr.op, expr.value);
    }
    case 'hand_count': {
      const p = expr.owner === 'self' ? me : opp;
      return compareNumber(p.hand.length, expr.op, expr.value);
    }
    case 'field_count': {
      const p = expr.owner === 'self' ? me : opp;
      return compareNumber(p.field.length, expr.op, expr.value);
    }
    case 'log_count': {
      const p = expr.owner === 'self' ? me : opp;
      return compareNumber(p.log.length, expr.op, expr.value);
    }
    case 'face_up_color_count': {
      const p = expr.owner === 'self' ? me : opp;
      const count = p.colorLine.filter((c) => c.faceUp).length;
      return compareNumber(count, expr.op, expr.value);
    }
    case 'all_colors_face_up': {
      const p = expr.owner === 'self' ? me : opp;
      return p.colorLine.length > 0 && p.colorLine.every((c) => c.faceUp);
    }
    case 'has_set_card': {
      const p = expr.owner === 'self' ? me : opp;
      return p.setArea !== null;
    }
    case 'under_card_count': {
      const p = expr.owner === 'self' ? me : opp;
      let count = 0;
      if (expr.target === 'channel') {
        count = p.channelUnderCards.length;
      } else if (expr.target === 'stage') {
        count = p.stage?.underCards.length ?? 0;
      } else {
        const selfObj =
          p.field.find((c) => c.instanceId === selfInstanceId) ??
          (p.stage?.instanceId === selfInstanceId ? p.stage : undefined);
        count = selfObj ? selfObj.underCards.length : p.channelUnderCards.length;
      }
      return compareNumber(count, expr.op, expr.value);
    }
    case 'exists_card': {
      const zones: CardZone[] = ['field', 'hand', 'log', 'deck', 'set_area'];
      for (const p of [me, opp]) {
        for (const z of zones) {
          for (const card of collectZoneCards(p, z)) {
            if (
              matchesCardFilter(
                expr.filter,
                card,
                z,
                p.id,
                me.id,
                selfInstanceId,
              )
            ) {
              return true;
            }
          }
        }
      }
      return false;
    }
  }
}

function getFilteredFieldCandidates(
  me: PlayerState,
  opp: PlayerState,
  filter: CardFilterExpr | null | undefined,
  defaultOwner: 'self' | 'opp',
  selfInstanceId?: string,
): { card: CardInstance; owner: PlayerState }[] {
  const results: { card: CardInstance; owner: PlayerState }[] = [];
  for (const p of [me, opp]) {
    for (const c of p.field) {
      if (filter) {
        if (matchesCardFilter(filter, c, 'field', p.id, me.id, selfInstanceId)) {
          results.push({ card: c, owner: p });
        }
      } else if ((defaultOwner === 'self' && p.id === me.id) || (defaultOwner === 'opp' && p.id === opp.id)) {
        results.push({ card: c, owner: p });
      }
    }
  }
  return results;
}

function applySingleFieldEffect(
  ctx: EffectContext,
  me: PlayerState,
  opp: PlayerState,
  target: CardInstance,
  owner: PlayerState,
  action: EffectAction,
  sourceName: string,
): void {
  const tDef = getCardDef(target.cardId);
  switch (action.type) {
    case 'power_mod': {
      target.powerModifier += action.amount;
      const sign = action.amount >= 0 ? '+' : '';
      ctx.addLog(`【${sourceName}】【${tDef.name}】のパワー ${sign}${action.amount}！`);
      break;
    }
    case 'power_mod_conditional': {
      const bonus =
        (tDef.power ?? 0) >= action.basePowerThreshold
          ? action.altAmount
          : action.amount;
      target.powerModifier += bonus;
      const sign = bonus >= 0 ? '+' : '';
      ctx.addLog(`【${sourceName}】【${tDef.name}】のパワー ${sign}${bonus}！`);
      break;
    }
    case 'set_orientation': {
      if (action.orientation === 'vertical') {
        ctx.standCard(owner.id, target);
        ctx.addLog(`【${sourceName}】【${tDef.name}】をタテにしました。`);
      } else {
        target.orientation = 'horizontal';
        ctx.addLog(`【${sourceName}】【${tDef.name}】をヨコにしました。`);
      }
      break;
    }
    case 'freeze': {
      target.cantStandNextTurn = true;
      ctx.addLog(`【${sourceName}】【${tDef.name}】は次のターンタテになりません。`);
      break;
    }
    case 'cant_color_call': {
      target.cantColorCallThisTurn = true;
      ctx.addLog(`【${sourceName}】【${tDef.name}】はこのターン中カラーコール不可！`);
      break;
    }
    case 'cant_attack': {
      target.cantAttackThisTurn = true;
      ctx.addLog(`【${sourceName}】【${tDef.name}】はこのターン中攻撃不可！`);
      break;
    }
    case 'cant_block': {
      target.cantBlockThisTurn = true;
      ctx.addLog(`【${sourceName}】【${tDef.name}】はこのターン中ブロッカー発動不可！`);
      break;
    }
    case 'grant_all_colors': {
      target.allColorsThisTurn = true;
      ctx.addLog(`【${sourceName}】【${tDef.name}】はこのターン中すべての色を得ました！`);
      break;
    }
    case 'send_to_log': {
      if (owner.id === me.id) {
        ctx.sendOwnFieldCardToLogByEffect(me.id, target);
      } else {
        const idx = opp.field.findIndex((c) => c.instanceId === target.instanceId);
        if (idx >= 0) {
          opp.field.splice(idx, 1);
          ctx.resetInstanceForLog(target);
          opp.log.push(target);
          ctx.addLog(`【${sourceName}】相手の【${tDef.name}】をログに置きました。`);
        }
      }
      break;
    }
    case 'return_to_hand': {
      const idx = owner.field.findIndex((c) => c.instanceId === target.instanceId);
      if (idx >= 0) {
        owner.field.splice(idx, 1);
        ctx.resetInstanceForLog(target);
        owner.hand.push(target);
        ctx.addLog(`【${sourceName}】【${tDef.name}】を手札に戻しました。`);
      }
      break;
    }
    case 'send_to_set_area': {
      const idx = owner.field.findIndex((c) => c.instanceId === target.instanceId);
      if (idx >= 0) {
        owner.field.splice(idx, 1);
        ctx.resetInstanceForLog(target);
        ctx.placeCardInSetArea(owner, target);
        ctx.addLog(`【${sourceName}】【${tDef.name}】をセットエリアに置きました。`);
      }
      break;
    }
  }
}

export function resolveDeclarativePick(
  ctx: EffectContext,
  player: PlayerState,
  opp: PlayerState,
  selectedIds: string[],
  cont: {
    label: string;
    action: EffectAction;
    sourceZone?: 'field' | 'hand' | 'log' | 'deck';
    topCards?: CardInstance[];
  },
): void {
  const action = cont.action;

  if (action.type === 'search_top_summon') {
    const pool = cont.topCards ?? [];
    const pickedId = selectedIds[0];
    const picked = pickedId ? pool.find((c) => c.instanceId === pickedId) : undefined;
    const rest = picked
      ? pool.filter((c) => c.instanceId !== picked.instanceId)
      : pool;
    player.deck.push(...rest);
    if (picked && player.field.length < 5) {
      ctx.resetInstanceForLog(picked);
      picked.orientation = action.orientation;
      player.field.push(picked);
      const pDef = getCardDef(picked.cardId);
      ctx.addLog(
        `【${cont.label}】デッキ上から【${pDef.name}】を${action.orientation === 'vertical' ? 'タテ' : 'ヨコ'}で登場させました！`,
      );
      ctx.applyLiverOnPlay(player, opp, picked, pDef);
    } else {
      ctx.addLog(`【${cont.label}】登場させず残りをデッキの下に置きました。`);
    }
    return;
  }

  if (action.type === 'split_top_deck') {
    const pool = cont.topCards ?? [];
    const pickedId = selectedIds[0];
    const picked = pickedId ? pool.find((c) => c.instanceId === pickedId) : pool[0];
    const rest = picked
      ? pool.filter((c) => c.instanceId !== picked.instanceId)
      : pool;
    if (picked) {
      player.hand.push(picked);
      ctx.addLog(`【${cont.label}】デッキ上から【${getCardDef(picked.cardId).name}】を手札に加えました。`);
    }
    const second = rest.shift();
    if (second) {
      if (action.secondDest === 'log') {
        ctx.resetInstanceForLog(second);
        player.log.push(second);
      } else if (action.secondDest === 'top') {
        player.deck.unshift(second);
      } else {
        player.deck.push(second);
      }
    }
    for (const c of rest) {
      if (action.restDest === 'log') {
        ctx.resetInstanceForLog(c);
        player.log.push(c);
      } else if (action.restDest === 'top') {
        player.deck.unshift(c);
      } else {
        player.deck.push(c);
      }
    }
    return;
  }

  if (selectedIds.length === 0) {
    ctx.addLog(`【${cont.label}】効果の選択をスキップしました。`);
    return;
  }

  const pickedId = selectedIds[0]!;
  if (action.type === 'summon_from_zone') {
    const zoneList = collectZoneCards(player, action.zone);
    for (const id of selectedIds) {
      if (player.field.length >= 5) break;
      const idx = zoneList.findIndex((c) => c.instanceId === id);
      if (idx < 0) continue;
      const [picked] = zoneList.splice(idx, 1);
      if (!picked) continue;
      ctx.resetInstanceForLog(picked);
      picked.orientation = action.orientation;
      player.field.push(picked);
      const pDef = getCardDef(picked.cardId);
      ctx.addLog(
        `【${cont.label}】【${pDef.name}】を${action.orientation === 'vertical' ? 'タテ' : 'ヨコ'}で登場させました！`,
      );
      ctx.applyLiverOnPlay(player, opp, picked, pDef);
    }
    if (action.zone === 'deck') {
      ctx.shuffleDeck(player.id);
    }
    return;
  }

  if (action.type === 'recycle_log_to_hand') {
    const idx = player.log.findIndex((c) => c.instanceId === pickedId);
    if (idx < 0) return;
    const [picked] = player.log.splice(idx, 1);
    if (!picked) return;
    ctx.resetInstanceForLog(picked);
    player.hand.push(picked);
    const pDef = getCardDef(picked.cardId);
    ctx.addLog(`【${cont.label}】ログから【${pDef.name}】を手札に加えました。`);
    return;
  }

  if (action.type === 'search_deck_to_hand') {
    const idx = player.deck.findIndex((c) => c.instanceId === pickedId);
    if (idx < 0) return;
    const [picked] = player.deck.splice(idx, 1);
    if (!picked) return;
    player.hand.push(picked);
    ctx.shuffleDeck(player.id);
    const pDef = getCardDef(picked.cardId);
    ctx.addLog(`【${cont.label}】デッキから【${pDef.name}】を手札に加えました。`);
    return;
  }

  if (action.type === 'play_stage_from_zone') {
    const zoneList = collectZoneCards(player, action.zone);
    const idx = zoneList.findIndex((c) => c.instanceId === pickedId);
    if (idx < 0) return;
    const [picked] = zoneList.splice(idx, 1);
    if (!picked) return;
    if (player.stage) {
      ctx.resetInstanceForLog(player.stage);
      player.log.push(player.stage);
    }
    ctx.resetInstanceForLog(picked);
    player.stage = picked;
    const pDef = getCardDef(picked.cardId);
    ctx.addLog(`【${cont.label}】ステージ【${pDef.name}】を登場させました！`);
    return;
  }

  if (action.type === 'play_event_from_log') {
    const idx = player.log.findIndex((c) => c.instanceId === pickedId);
    if (idx < 0) return;
    const picked = player.log[idx];
    if (!picked) return;
    const pDef = getCardDef(picked.cardId);
    ctx.addLog(`【${cont.label}】ログからイベント【${pDef.name}】を発動！`);
    ctx.applyEventEffect(player, opp, pDef);
    return;
  }

  if (action.type === 'place_in_set_area' && action.zone !== 'deck_top') {
    const zoneList = collectZoneCards(player, action.zone);
    const idx = zoneList.findIndex((c) => c.instanceId === pickedId);
    if (idx < 0) return;
    const [picked] = zoneList.splice(idx, 1);
    if (!picked) return;
    ctx.placeCardInSetArea(player, picked);
    ctx.addLog(`【${cont.label}】セットエリアにカードを置きました。`);
    return;
  }

  // フィールド対象（複数選択対応）
  for (const id of selectedIds) {
    const owner = player.field.some((c) => c.instanceId === id) ? player : opp;
    const target = owner.field.find((c) => c.instanceId === id);
    if (!target) continue;
    applySingleFieldEffect(ctx, player, opp, target, owner, action, cont.label);
  }
}

function payAbilityCost(
  ctx: EffectContext,
  me: PlayerState,
  _opp: PlayerState,
  cost: AbilityCost | null | undefined,
  selfCard?: CardInstance,
): string | null {
  if (!cost || cost.kind === 'none') return null;
  switch (cost.kind) {
    case 'discard_hand': {
      const count = Math.max(1, cost.count || 1);
      if (me.hand.length < count) {
        return `手札が${count}枚以上必要です`;
      }
      for (let i = 0; i < count; i++) {
        const card = me.hand.pop()!;
        ctx.resetInstanceForLog(card);
        me.log.push(card);
      }
      ctx.addLog(`コストとして手札を${count}枚ログに置きました。`);
      return null;
    }
    case 'rest_field': {
      const cands = me.field.filter(
        (c) =>
          c.orientation === 'vertical' &&
          matchesCardFilter(
            cost.filter,
            c,
            'field',
            me.id,
            me.id,
            selfCard?.instanceId,
          ),
      );
      if (cands.length === 0) {
        return 'コストとしてヨコにできるタテの自ライバーがいません';
      }
      const chosen = cands[0]!;
      chosen.orientation = 'horizontal';
      ctx.addLog(
        `コストとして【${getCardDef(chosen.cardId).name}】をヨコにしました。`,
      );
      return null;
    }
    case 'send_self_to_log': {
      if (!selfCard) return '自身をログに置けません';
      ctx.sendOwnFieldCardToLogByEffect(me.id, selfCard);
      return null;
    }
    case 'send_field_to_log': {
      const cands = me.field.filter((c) =>
        matchesCardFilter(
          cost.filter,
          c,
          'field',
          me.id,
          me.id,
          selfCard?.instanceId,
        ),
      );
      if (cands.length === 0) {
        return 'コストとしてログに置ける自ライバーがいません';
      }
      ctx.sendOwnFieldCardToLogByEffect(me.id, cands[0]!);
      return null;
    }
    case 'reveal_own_color': {
      const count = Math.max(1, cost.count || 1);
      const down = me.colorLine.filter((c) => !c.faceUp).length;
      if (down < count) {
        return `裏向きのカラーカードが${count}枚以上必要です`;
      }
      for (let i = 0; i < count; i++) {
        ctx.revealOneColorCard(me.id);
      }
      return null;
    }
    case 'return_self_to_hand': {
      if (!selfCard) return '自身を手札に戻せません';
      const idx = me.field.findIndex((c) => c.instanceId === selfCard.instanceId);
      if (idx < 0) return '自身がフィールドにありません';
      me.field.splice(idx, 1);
      ctx.resetInstanceForLog(selfCard);
      me.hand.push(selfCard);
      ctx.addLog(`コストとして【${getCardDef(selfCard.cardId).name}】を手札に戻しました。`);
      return null;
    }
    case 'return_set_to_hand': {
      if (!me.setArea) return 'セットエリアにカードがありません';
      const card = me.setArea;
      me.setArea = null;
      ctx.resetInstanceForLog(card);
      me.hand.push(card);
      ctx.addLog('コストとしてセットエリアのカードを手札に戻しました。');
      return null;
    }
    case 'mill_deck': {
      const count = Math.max(1, cost.count || 1);
      if (me.deck.length < count) {
        return `デッキが${count}枚以上必要です`;
      }
      for (let i = 0; i < count; i++) {
        ctx.millTopCard(me.id);
      }
      return null;
    }
  }
}

function executeActionsList(
  ctx: EffectContext,
  me: PlayerState,
  opp: PlayerState,
  actions: EffectAction[],
  defaultTargetFilter: CardFilterExpr | null | undefined,
  sourceDef: CardDefinition,
  selfCard?: CardInstance,
  targetInstanceId?: string,
  lastRevealedCards?: CardInstance[],
): void {
  for (const action of actions) {
    const effFilter =
      ('filter' in action ? action.filter : undefined) ?? defaultTargetFilter;

    switch (action.type) {
      case 'cost_value_override':
      case 'deck_level_override':
      case 'revive_lost_liver':
      case 'stack_lost_liver_under':
        // 常在オーバーライド／バトル敗北時専用ハンドラ側で処理
        break;
      case 'reveal_color_and_branch': {
        const targetPlayer = action.target === 'self' ? me : opp;
        const revealed = ctx.revealOneColorCard(targetPlayer.id);
        if (!revealed) break;
        const matched =
          action.matchMode === 'self_colors'
            ? sourceDef.colors.includes(revealed.colorCard.color)
            : sourceDef.colors.length > 0
              ? sourceDef.colors.includes(revealed.colorCard.color)
              : false;
        const branchActs = matched
          ? action.thenActions
          : (action.elseActions ?? []);
        if (branchActs.length > 0) {
          executeActionsList(
            ctx,
            me,
            opp,
            branchActs,
            defaultTargetFilter,
            sourceDef,
            selfCard,
            targetInstanceId,
            lastRevealedCards,
          );
        }
        break;
      }
      case 'conditional_branch': {
        const matched = evaluateCondition(
          action.condition,
          me,
          opp,
          selfCard?.instanceId,
        );
        const branchActions = matched
          ? action.thenActions
          : (action.elseActions ?? []);
        if (branchActions.length > 0) {
          executeActionsList(
            ctx,
            me,
            opp,
            branchActions,
            defaultTargetFilter,
            sourceDef,
            selfCard,
            targetInstanceId,
            lastRevealedCards,
          );
        }
        break;
      }
      case 'reorder_top_deck': {
        const count = Math.max(1, action.count || 3);
        const top = me.deck.splice(0, Math.min(count, me.deck.length));
        if (top.length === 0) break;
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: `【${sourceDef.name}】デッキ上${top.length}枚の順番を並び替え`,
          description:
            action.position === 'top_or_bottom'
              ? '好きな順番に並び替え、デッキの上か下に置きます。'
              : `好きな順番に並び替え、デッキの${action.position === 'top' ? '上' : '下'}に置きます。`,
          kind: 'order_cards',
          cards: top,
          canSkip: false,
          continuation: {
            type: 'order_to_deck',
            label: sourceDef.name,
            position: action.position,
          },
        });
        break;
      }
      case 'split_top_deck': {
        const count = Math.max(1, action.count || 3);
        const top = me.deck.splice(0, Math.min(count, me.deck.length));
        if (top.length === 0) break;
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: `【${sourceDef.name}】手札に加えるカードを選択`,
          description: `デッキ上${top.length}枚から1枚を手札に加え、残りを振り分けます。`,
          kind: 'pick_from_cards',
          cards: top,
          canSkip: false,
          continuation: {
            type: 'declarative_pick',
            label: sourceDef.name,
            action,
            sourceZone: 'deck',
            topCards: top,
          },
        });
        break;
      }
      case 'reveal_top_and_branch': {
        if (action.shuffleBefore) {
          ctx.shuffleDeck(me.id);
        }
        const count = Math.max(1, action.count || 3);
        const revealed = me.deck.splice(0, Math.min(count, me.deck.length));
        if (revealed.length === 0) break;

        ctx.setReveal(
          `【${sourceDef.name}】デッキ上${revealed.length}枚を公開`,
          revealed.map((c) => c.cardId),
        );

        let matched = false;
        const levels = revealed.map((c) => ctx.getDeckLevel(c));
        if (action.check === 'all_same_level') {
          matched =
            revealed.length === count &&
            levels.every((lv) => lv === levels[0]);
        } else if (action.check === 'all_level_eq') {
          const expected = action.checkValue ?? 3;
          matched =
            revealed.length === count &&
            levels.every((lv) => lv === expected);
        } else if (action.check === 'any_not_level_eq') {
          const expected = action.checkValue ?? 3;
          matched = levels.some((lv) => lv !== expected);
        } else if (action.check === 'matches_filter') {
          matched = revealed.some((c) =>
            matchesCardFilter(
              action.checkFilter,
              c,
              'deck',
              me.id,
              me.id,
              selfCard?.instanceId,
            ),
          );
        }

        if (action.returnTo === 'bottom') {
          me.deck.push(...revealed);
        } else if (action.returnTo === 'top') {
          me.deck.unshift(...revealed);
        } else if (action.returnTo === 'log') {
          for (const c of revealed) {
            ctx.resetInstanceForLog(c);
            me.log.push(c);
          }
        }

        ctx.addLog(
          `【${sourceDef.name}】デッキ上${revealed.length}枚を公開 → 判定: ${matched ? '一致！' : '不一致'}`,
        );

        if (matched && action.thenActions.length > 0) {
          executeActionsList(
            ctx,
            me,
            opp,
            action.thenActions,
            defaultTargetFilter,
            sourceDef,
            selfCard,
            targetInstanceId,
            revealed,
          );
        } else if (!matched && action.elseActions && action.elseActions.length > 0) {
          executeActionsList(
            ctx,
            me,
            opp,
            action.elseActions,
            defaultTargetFilter,
            sourceDef,
            selfCard,
            targetInstanceId,
            revealed,
          );
        }
        break;
      }
      case 'play_revealed_event': {
        const rev = lastRevealedCards?.[0];
        if (!rev) break;
        const rDef = getCardDef(rev.cardId);
        if (rDef.type === 'event') {
          ctx.addLog(`【${sourceDef.name}】公開されたイベント【${rDef.name}】を発動！`);
          ctx.applyEventEffect(me, opp, rDef);
        }
        break;
      }
      case 'cancel_battle':
      case 'cancel_attack':
      case 'cancel_color_call':
        // 中止系は割り込みパイプライン (getCancelDefenseOptions) 側で処理する
        break;
      case 'draw': {
        const pid = action.target === 'self' ? me.id : opp.id;
        const drawn = ctx.drawCards(pid, Math.max(1, action.count || 1));
        ctx.addLog(`【${sourceDef.name}】${drawn}枚ドローしました。`);
        break;
      }
      case 'draw_to_hand_size': {
        const targetPlayer = action.target === 'self' ? me : opp;
        const need = Math.max(0, action.handSize - targetPlayer.hand.length);
        if (need > 0) {
          const drawn = ctx.drawCards(targetPlayer.id, need);
          ctx.addLog(
            `【${sourceDef.name}】手札が${action.handSize}枚になるよう${drawn}枚ドローしました。`,
          );
        }
        break;
      }
      case 'stack_under_and_trigger': {
        const hostCard =
          action.destination === 'stage'
            ? me.stage
            : action.destination === 'self'
              ? (selfCard ?? me.stage)
              : null;
        const underList =
          action.destination === 'channel'
            ? me.channelUnderCards
            : hostCard?.underCards;
        if (!underList) break;

        const n = Math.max(1, action.count || 1);
        let placed = 0;
        if (action.source === 'deck_top') {
          for (let i = 0; i < n; i++) {
            const top = me.deck.shift();
            if (!top) break;
            ctx.resetInstanceForLog(top);
            underList.push(top);
            placed++;
          }
        } else if (action.source === 'hand') {
          for (let i = 0; i < n; i++) {
            const h = me.hand.pop();
            if (!h) break;
            ctx.resetInstanceForLog(h);
            underList.push(h);
            placed++;
          }
        }
        if (placed === 0) break;

        ctx.addLog(
          `【${sourceDef.name}】カード${placed}枚を下に置きました（現在 ${underList.length}枚）。`,
        );

        if (action.onPlaceActions && action.onPlaceActions.length > 0) {
          executeActionsList(
            ctx,
            me,
            opp,
            action.onPlaceActions,
            defaultTargetFilter,
            sourceDef,
            selfCard,
            targetInstanceId,
            lastRevealedCards,
          );
        }

        const threshold = action.threshold ?? 0;
        if (threshold > 0 && underList.length >= threshold) {
          const moved = underList.splice(0, underList.length);
          const clearTo = action.onReachClearTo ?? 'deck_bottom';
          if (action.includeSelfOnClear && hostCard && me.stage?.instanceId === hostCard.instanceId) {
            me.stage = null;
            ctx.resetInstanceForLog(hostCard);
            if (clearTo === 'log') me.log.push(hostCard);
            else me.deck.push(hostCard);
          }
          for (const c of moved) {
            ctx.resetInstanceForLog(c);
            if (clearTo === 'log') me.log.push(c);
            else me.deck.push(c);
          }
          ctx.addLog(
            `【${sourceDef.name}】下のカードが${threshold}枚達成！${clearTo === 'log' ? 'ログ' : 'デッキの下'}に置きました。`,
          );
          if (action.thenActions && action.thenActions.length > 0) {
            executeActionsList(
              ctx,
              me,
              opp,
              action.thenActions,
              defaultTargetFilter,
              sourceDef,
              selfCard,
              targetInstanceId,
              lastRevealedCards,
            );
          }
        }
        break;
      }
      case 'mill': {
        const pid = action.target === 'self' ? me.id : opp.id;
        const n = Math.max(1, action.count || 1);
        for (let i = 0; i < n; i++) {
          ctx.millTopCard(pid);
        }
        ctx.addLog(`【${sourceDef.name}】デッキ上から${n}枚ログに置きました。`);
        break;
      }
      case 'reveal_color': {
        const n = Math.max(1, action.count || 1);
        if (action.target === 'both') {
          const meDown = me.colorLine.filter((c) => !c.faceUp).length;
          const oppDown = opp.colorLine.filter((c) => !c.faceUp).length;
          // 「まで」がない場合は両者に裏向きカラーがn枚以上必要
          if (!action.upTo && (meDown < n || oppDown < n)) {
            ctx.addLog(`【${sourceDef.name}】両者の裏向きカラーが不足しているため不発。`);
            break;
          }
          for (let i = 0; i < n; i++) {
            ctx.revealOneColorCard(me.id);
            ctx.revealOneColorCard(opp.id);
          }
          break;
        }
        const targetPlayer = action.target === 'self' ? me : opp;
        const downCount = targetPlayer.colorLine.filter((c) => !c.faceUp).length;
        if (!action.upTo && downCount < n) {
          ctx.addLog(`【${sourceDef.name}】裏向きカラーが${n}枚未満のため不発。`);
          break;
        }
        for (let i = 0; i < n; i++) {
          ctx.revealOneColorCard(targetPlayer.id);
        }
        break;
      }
      case 'search_top_summon': {
        if (me.field.length >= 5) break;
        const count = Math.max(1, action.count || 3);
        const top = me.deck.splice(0, Math.min(count, me.deck.length));
        if (top.length === 0) break;
        const eligible = top.filter((c) => {
          if (getCardDef(c.cardId).type !== 'liver') return false;
          return matchesCardFilter(
            effFilter,
            c,
            'deck',
            me.id,
            me.id,
            selfCard?.instanceId,
          );
        });
        if (eligible.length === 0) {
          me.deck.push(...top);
          ctx.setReveal(
            `【${sourceDef.name}】デッキ上${top.length}枚（対象なし）`,
            top.map((c) => c.cardId),
          );
          ctx.addLog(`【${sourceDef.name}】デッキ上${top.length}枚に対象がありませんでした。`);
        } else {
          ctx.setPendingChoice({
            id: `choice-${ctx.state.nextLogId++}`,
            playerId: me.id,
            title: `【${sourceDef.name}】デッキ上から登場させるライバーを選択`,
            description: `デッキの上から${top.length}枚から1枚までを${action.orientation === 'vertical' ? 'タテ' : 'ヨコ'}で登場させ、残りをデッキの下に置きます。`,
            kind: 'pick_from_cards',
            cards: top,
            eligibleIds: eligible.map((c) => c.instanceId),
            canSkip: action.upTo !== false,
            continuation: {
              type: 'declarative_pick',
              label: sourceDef.name,
              action,
              sourceZone: 'deck',
              topCards: top,
            },
          });
        }
        break;
      }
      case 'power_mod_conditional': {
        const cands = getFilteredFieldCandidates(
          me,
          opp,
          effFilter,
          'self',
          selfCard?.instanceId,
        );
        if (cands.length === 0) break;
        const direct = targetInstanceId
          ? cands.find((c) => c.card.instanceId === targetInstanceId)
          : cands.length === 1
            ? cands[0]
            : undefined;
        if (direct) {
          applySingleFieldEffect(
            ctx,
            me,
            opp,
            direct.card,
            direct.owner,
            action,
            sourceDef.name,
          );
        } else {
          ctx.setPendingChoice({
            id: `choice-${ctx.state.nextLogId++}`,
            playerId: me.id,
            title: `【${sourceDef.name}】パワーを上げるライバーを選択`,
            description: `パワー+${action.amount}（元パワー${action.basePowerThreshold}以上なら+${action.altAmount}）するライバーを1枚選んでください。`,
            kind: 'pick_from_cards',
            cards: cands.map((c) => c.card),
            canSkip: false,
            continuation: {
              type: 'declarative_pick',
              label: sourceDef.name,
              action,
              sourceZone: 'field',
            },
          });
        }
        break;
      }
      case 'search_top_to_hand': {
        const count = Math.max(1, action.count || 3);
        const top = me.deck.splice(0, Math.min(count, me.deck.length));
        if (top.length === 0) break;
        const eligible = top.filter((c) =>
          matchesCardFilter(
            effFilter,
            c,
            'deck',
            me.id,
            me.id,
            selfCard?.instanceId,
          ),
        );
        if (eligible.length === 0) {
          me.deck.push(...top);
          ctx.setReveal(
            `【${sourceDef.name}】デッキ上${top.length}枚（対象なし）`,
            top.map((c) => c.cardId),
          );
          ctx.addLog(`【${sourceDef.name}】デッキ上${top.length}枚に対象がありませんでした。`);
        } else {
          ctx.setPendingChoice({
            id: `choice-${ctx.state.nextLogId++}`,
            playerId: me.id,
            title: `【${sourceDef.name}】手札に加えるカードを選択`,
            description: `デッキの上から${top.length}枚から1枚まで手札に加え、残りをデッキの下に置きます。`,
            kind: 'pick_from_cards',
            cards: top,
            eligibleIds: eligible.map((c) => c.instanceId),
            canSkip: true,
            continuation: {
              type: 'search_top_to_hand',
              label: sourceDef.name,
              returnTo: 'bottom',
              revealPicked: true,
            },
          });
        }
        break;
      }
      case 'search_deck_to_hand': {
        const cands = me.deck.filter((c) =>
          matchesCardFilter(
            effFilter,
            c,
            'deck',
            me.id,
            me.id,
            selfCard?.instanceId,
          ),
        );
        if (cands.length === 0) {
          ctx.shuffleDeck(me.id);
          ctx.addLog(`【${sourceDef.name}】デッキに対象がありませんでした。`);
          break;
        }
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: `【${sourceDef.name}】デッキから手札に加えるカードを選択`,
          description: 'デッキから1枚まで手札に加え、デッキをシャッフルします。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: true,
          continuation: {
            type: 'declarative_pick',
            label: sourceDef.name,
            action,
            sourceZone: 'deck',
          },
        });
        break;
      }
      case 'sp_call_hidden': {
        if (selfCard) {
          ctx.spCallHiddenColor(me, selfCard);
        }
        break;
      }
      case 'return_set_to_hand': {
        if (me.setArea) {
          const card = me.setArea;
          me.setArea = null;
          ctx.resetInstanceForLog(card);
          me.hand.push(card);
          ctx.addLog(`【${sourceDef.name}】セットエリアのカードを手札に戻しました。`);
        }
        break;
      }
      case 'play_stage_from_zone': {
        const zoneCards = collectZoneCards(me, action.zone);
        const cands = zoneCards.filter((c) => {
          if (getCardDef(c.cardId).type !== 'stage') return false;
          return matchesCardFilter(
            effFilter,
            c,
            action.zone,
            me.id,
            me.id,
            selfCard?.instanceId,
          );
        });
        if (cands.length === 0) break;
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: `【${sourceDef.name}】登場させるステージを選択`,
          description: `${action.zone === 'hand' ? '手札' : 'ログ'}から登場させるステージを選んでください。`,
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: action.optional !== false,
          continuation: {
            type: 'declarative_pick',
            label: sourceDef.name,
            action,
            sourceZone: action.zone,
          },
        });
        break;
      }
      case 'play_event_from_log': {
        const cands = me.log.filter((c) => {
          if (getCardDef(c.cardId).type !== 'event') return false;
          return matchesCardFilter(
            effFilter,
            c,
            'log',
            me.id,
            me.id,
            selfCard?.instanceId,
          );
        });
        if (cands.length === 0) break;
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: `【${sourceDef.name}】ログから発動するイベントを選択`,
          description: 'ログから発動するイベントを選んでください。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: action.optional !== false,
          continuation: {
            type: 'declarative_pick',
            label: sourceDef.name,
            action,
            sourceZone: 'log',
          },
        });
        break;
      }
      case 'place_in_set_area': {
        if (action.zone === 'deck_top') {
          ctx.lookTop3ToSet(me, sourceDef.name);
          break;
        }
        const srcZone: 'hand' | 'log' = action.zone;
        const zoneCards = collectZoneCards(me, srcZone);
        const cands = zoneCards.filter((c) =>
          matchesCardFilter(
            effFilter,
            c,
            srcZone,
            me.id,
            me.id,
            selfCard?.instanceId,
          ),
        );
        if (cands.length === 0) break;
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: `【${sourceDef.name}】セットエリアに置くカードを選択`,
          description: `${srcZone === 'hand' ? '手札' : 'ログ'}からセットエリアに置くカードを選んでください。`,
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: action.optional !== false,
          continuation: {
            type: 'declarative_pick',
            label: sourceDef.name,
            action,
            sourceZone: srcZone,
          },
        });
        break;
      }
      case 'power_mod':
      case 'set_orientation':
      case 'freeze':
      case 'cant_color_call':
      case 'cant_attack':
      case 'cant_block':
      case 'grant_all_colors':
      case 'send_to_log':
      case 'return_to_hand':
      case 'send_to_set_area': {
        if (
          (action.type === 'power_mod' || action.type === 'grant_all_colors') &&
          action.scope === 'self'
        ) {
          if (selfCard) {
            applySingleFieldEffect(
              ctx,
              me,
              opp,
              selfCard,
              me,
              action,
              sourceDef.name,
            );
          }
          break;
        }
        const defaultOwner: 'self' | 'opp' =
          action.type === 'power_mod' && action.amount > 0
            ? 'self'
            : action.type === 'set_orientation' && action.orientation === 'vertical'
              ? 'self'
              : 'opp';
        const cands = getFilteredFieldCandidates(
          me,
          opp,
          effFilter,
          defaultOwner,
          selfCard?.instanceId,
        );
        if (cands.length === 0) break;

        if (action.scope === 'all') {
          for (const { card, owner } of cands) {
            applySingleFieldEffect(
              ctx,
              me,
              opp,
              card,
              owner,
              action,
              sourceDef.name,
            );
          }
        } else {
          const reqCount = Math.max(1, action.count ?? 1);
          const upTo = Boolean(action.upTo);
          // 「まで」が無いのに候補が指定枚数未満の場合は発動できない（不発）
          if (!upTo && cands.length < reqCount) {
            ctx.addLog(
              `【${sourceDef.name}】対象が${reqCount}枚未満のため効果は発動しませんでした。`,
            );
            break;
          }
          if (reqCount === 1 && !upTo) {
            const direct = targetInstanceId
              ? cands.find((c) => c.card.instanceId === targetInstanceId)
              : cands.length === 1
                ? cands[0]
                : undefined;
            if (direct) {
              applySingleFieldEffect(
                ctx,
                me,
                opp,
                direct.card,
                direct.owner,
                action,
                sourceDef.name,
              );
              break;
            }
          }
          if (reqCount === 1) {
            ctx.setPendingChoice({
              id: `choice-${ctx.state.nextLogId++}`,
              playerId: me.id,
              title: `【${sourceDef.name}】対象ライバーを選択`,
              description: upTo
                ? '効果を適用するライバーを1枚まで選べます（スキップ可）。'
                : '効果を適用するライバーを1枚選んでください。',
              kind: 'pick_from_cards',
              cards: cands.map((c) => c.card),
              canSkip: upTo,
              continuation: {
                type: 'declarative_pick',
                label: sourceDef.name,
                action,
                sourceZone: 'field',
              },
            });
          } else {
            const maxSel = Math.min(reqCount, cands.length);
            const minSel = upTo ? 0 : reqCount;
            ctx.setPendingChoice({
              id: `choice-${ctx.state.nextLogId++}`,
              playerId: me.id,
              title: `【${sourceDef.name}】対象ライバーを${upTo ? `${maxSel}枚まで` : `${reqCount}枚`}選択`,
              description: upTo
                ? `効果を適用するライバーを0〜${maxSel}枚選んでください。`
                : `効果を適用するライバーをちょうど${reqCount}枚選んでください。`,
              kind: 'pick_multiple',
              cards: cands.map((c) => c.card),
              canSkip: upTo,
              minSelect: minSel,
              maxSelect: maxSel,
              continuation: {
                type: 'declarative_pick',
                label: sourceDef.name,
                action,
                sourceZone: 'field',
              },
            });
          }
        }
        break;
      }
      case 'summon_from_zone': {
        if (me.field.length >= 5) break;
        const zoneCards = collectZoneCards(me, action.zone);
        const cands = zoneCards.filter((c) => {
          const d = getCardDef(c.cardId);
          if (d.type !== 'liver') return false;
          return matchesCardFilter(
            effFilter,
            c,
            action.zone,
            me.id,
            me.id,
            selfCard?.instanceId,
            sourceDef,
          );
        });
        if (cands.length === 0) {
          if (action.zone === 'deck') ctx.shuffleDeck(me.id);
          break;
        }
        const reqCount = Math.max(1, action.count ?? 1);
        const space = 5 - me.field.length;
        const maxSel = Math.min(reqCount, cands.length, space);
        const isMulti = reqCount > 1;
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: `【${sourceDef.name}】登場させるライバーを選択${isMulti ? `（${maxSel}枚まで）` : ''}`,
          description: `${action.zone === 'hand' ? '手札' : action.zone === 'log' ? 'ログ' : 'デッキ'}から登場させるライバーを選んでください。`,
          kind: isMulti ? 'pick_multiple' : 'pick_from_cards',
          cards: cands,
          canSkip: action.optional !== false,
          ...(isMulti ? { minSelect: 0, maxSelect: maxSel } : {}),
          continuation: {
            type: 'declarative_pick',
            label: sourceDef.name,
            action,
            sourceZone: action.zone,
          },
        });
        break;
      }
      case 'recycle_log_to_hand': {
        const cands = me.log.filter((c) =>
          matchesCardFilter(
            effFilter,
            c,
            'log',
            me.id,
            me.id,
            selfCard?.instanceId,
          ),
        );
        if (cands.length === 0) break;
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: `【${sourceDef.name}】ログから手札に加えるカードを選択`,
          description: 'ログから手札に加えるカードを1枚選んでください。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: action.optional !== false,
          continuation: {
            type: 'declarative_pick',
            label: sourceDef.name,
            action,
            sourceZone: 'log',
          },
        });
        break;
      }
    }
  }
}

export function executeDeclarativeAbility(
  ctx: EffectContext,
  me: PlayerState,
  opp: PlayerState,
  ability: CardAbility,
  sourceDef: CardDefinition,
  selfCard?: CardInstance,
  targetInstanceId?: string,
): string | null {
  if (!ability.actions || ability.actions.length === 0) return null;
  if (!evaluateCondition(ability.condition, me, opp, selfCard?.instanceId)) {
    return '発動条件を満たしていません';
  }
  const costErr = payAbilityCost(ctx, me, opp, ability.cost, selfCard);
  if (costErr) return costErr;

  executeActionsList(
    ctx,
    me,
    opp,
    ability.actions,
    ability.targetFilter,
    sourceDef,
    selfCard,
    targetInstanceId,
  );
  return null;
}

/* ==================== 共通「中止」割り込みパイプライン ==================== */

export interface CancelDefenseOption {
  /** UIでクリック対象・コスト支払い対象となるフィールドカード */
  card: CardInstance;
  /** 効果の発生源（チャンネルまたはフィールドカード） */
  sourceKind: 'channel' | 'field';
  sourceInstanceId?: string;
  sourceName: string;
  label: string;
  actionType: 'cancel_battle' | 'cancel_attack' | 'cancel_color_call';
  costKind: 'send_card_to_log' | 'reveal_own_color';
  oncePerTurn: boolean;
}

export interface CancelDefensePlayerView {
  id: PlayerId;
  channel: CardDefinition;
  channelUsedThisTurn: boolean;
  usedOncePerTurnIds: string[];
  field: CardInstance[];
  colorLine: { id: string; faceUp: boolean }[];
}

/**
 * 攻撃またはカラーコールに対して、防御側が発動可能な「中止」オプションを
 * 宣言的データ（abilities[]）＋既存互換カードから統一的に収集する。
 */
export function getCancelDefenseOptions(
  defender: CancelDefensePlayerView,
  attackerPlayer: CancelDefensePlayerView | undefined,
  kind: 'attack' | 'color_call',
  targetCard?: CardInstance,
): CancelDefenseOption[] {
  const options: CancelDefenseOption[] = [];
  const seenKey = new Set<string>();

  const pushUnique = (opt: CancelDefenseOption) => {
    const key = `${opt.card.instanceId}:${opt.sourceKind}:${opt.actionType}:${opt.costKind}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);
    options.push(opt);
  };

  // 1. 宣言的 abilities[] からの自動収集
  const checkSourceAbilities = (
    sourceDef: CardDefinition,
    sourceKind: 'channel' | 'field',
    sourceCard?: CardInstance,
  ) => {
    for (const ab of sourceDef.abilities ?? []) {
      const cancelAct = (ab.actions ?? []).find(
        (a): a is Extract<EffectAction, { type: 'cancel_battle' | 'cancel_attack' | 'cancel_color_call' }> =>
          a.type === 'cancel_battle' ||
          a.type === 'cancel_attack' ||
          a.type === 'cancel_color_call',
      );
      if (!cancelAct) continue;

      if (kind === 'attack' && cancelAct.type === 'cancel_color_call') continue;
      if (kind === 'color_call' && cancelAct.type !== 'cancel_color_call') continue;

      // ターン1回チェック
      if (ab.oncePerTurn) {
        if (sourceKind === 'channel' && defender.channelUsedThisTurn) continue;
        if (
          sourceKind === 'field' &&
          sourceCard &&
          defender.usedOncePerTurnIds.includes(sourceCard.instanceId)
        ) {
          continue;
        }
      }

      // 発動元自身がヨコである必要があるか
      if (
        cancelAct.requireSelfHorizontal &&
        sourceCard &&
        sourceCard.orientation !== 'horizontal'
      ) {
        continue;
      }

      // 攻撃対象（targetCard）の条件チェック
      if (kind === 'attack' && targetCard && cancelAct.triggerTargetFilter) {
        if (
          !matchesCardFilter(
            cancelAct.triggerTargetFilter,
            targetCard,
            'field',
            defender.id,
            defender.id,
            sourceCard?.instanceId,
          )
        ) {
          continue;
        }
      }

      // 発動条件（ConditionExpr）チェック（PlayerState 全量がある場合のみ評価）
      if (
        ab.condition &&
        attackerPlayer &&
        'hand' in defender &&
        'hand' in attackerPlayer &&
        !evaluateCondition(
          ab.condition,
          defender as PlayerState,
          attackerPlayer as PlayerState,
          sourceCard?.instanceId,
        )
      ) {
        continue;
      }

      // コスト別の候補カード展開
      const cost = ab.cost;
      if (cost?.kind === 'reveal_own_color') {
        if (
          sourceCard &&
          defender.colorLine.filter((c) => !c.faceUp).length >= Math.max(1, cost.count || 1)
        ) {
          pushUnique({
            card: sourceCard,
            sourceKind,
            sourceInstanceId: sourceCard.instanceId,
            sourceName: sourceDef.name,
            label: '🛡️ カラー表で中止',
            actionType: cancelAct.type,
            costKind: 'reveal_own_color',
            oncePerTurn: ab.oncePerTurn,
          });
        }
      } else if (cost?.kind === 'send_field_to_log') {
        for (const c of defender.field) {
          if (
            matchesCardFilter(
              cost.filter,
              c,
              'field',
              defender.id,
              defender.id,
              sourceCard?.instanceId,
            )
          ) {
            pushUnique({
              card: c,
              sourceKind,
              sourceInstanceId: sourceCard?.instanceId,
              sourceName: sourceDef.name,
              label:
                cancelAct.type === 'cancel_color_call'
                  ? '🛡️ コール中止'
                  : '🛡️ ログ送り中止',
              actionType: cancelAct.type,
              costKind: 'send_card_to_log',
              oncePerTurn: ab.oncePerTurn,
            });
          }
        }
      } else if (cost?.kind === 'send_self_to_log' && sourceCard) {
        pushUnique({
          card: sourceCard,
          sourceKind,
          sourceInstanceId: sourceCard.instanceId,
          sourceName: sourceDef.name,
          label: '🛡️ ログ送り中止',
          actionType: cancelAct.type,
          costKind: 'send_card_to_log',
          oncePerTurn: ab.oncePerTurn,
        });
      }
    }
  };

  checkSourceAbilities(defender.channel, 'channel');
  for (const c of defender.field) {
    checkSourceAbilities(getCardDef(c.cardId), 'field', c);
  }

  // 2. 既存カード（official JSON 未更新時でも互換動作させるフォールバック）
  if (kind === 'attack' && targetCard) {
    const tDef = getCardDef(targetCard.cardId);
    for (const c of defender.field) {
      const d = getCardDef(c.cardId);
      const isRestGuard =
        c.orientation === 'horizontal' &&
        ((d.id === 'NJ-SD02-006' && tDef.name !== 'エクス・アルビオ') ||
          (d.id === 'NJ-BP01-006' && tDef.name !== '剣持刀也') ||
          (d.id === 'NJ-BP01-076' && tDef.name !== '花籠つばさ'));
      if (isRestGuard) {
        pushUnique({
          card: c,
          sourceKind: 'field',
          sourceInstanceId: c.instanceId,
          sourceName: d.name,
          label: '🛡️ ログ送り中止',
          actionType: 'cancel_battle',
          costKind: 'send_card_to_log',
          oncePerTurn: false,
        });
      } else if (
        tDef.id === 'NJ-BP01-015' &&
        !defender.usedOncePerTurnIds.includes(targetCard.instanceId) &&
        c.instanceId !== targetCard.instanceId
      ) {
        pushUnique({
          card: c,
          sourceKind: 'field',
          sourceInstanceId: targetCard.instanceId,
          sourceName: tDef.name,
          label: '🛡️ リオン身代わり',
          actionType: 'cancel_attack',
          costKind: 'send_card_to_log',
          oncePerTurn: true,
        });
      }
    }
  } else if (kind === 'color_call') {
    if (defender.channel.id === 'NJ-BP01-002' && !defender.channelUsedThisTurn) {
      for (const c of defender.field) {
        if (
          c.orientation === 'horizontal' &&
          getCardDef(c.cardId).name === 'でびでび・でびる'
        ) {
          pushUnique({
            card: c,
            sourceKind: 'channel',
            sourceName: defender.channel.name,
            label: '😈 コール中止',
            actionType: 'cancel_color_call',
            costKind: 'send_card_to_log',
            oncePerTurn: true,
          });
        }
      }
    }
    if (defender.colorLine.some((cc) => !cc.faceUp)) {
      for (const c of defender.field) {
        if (
          c.cardId === 'NJ-BP01-085' &&
          c.orientation === 'horizontal' &&
          !defender.usedOncePerTurnIds.includes(c.instanceId)
        ) {
          pushUnique({
            card: c,
            sourceKind: 'field',
            sourceInstanceId: c.instanceId,
            sourceName: getCardDef(c.cardId).name,
            label: '👑 コール中止',
            actionType: 'cancel_color_call',
            costKind: 'reveal_own_color',
            oncePerTurn: true,
          });
        }
      }
    }
  }

  return options;
}

export function executeCancelDefenseOption(
  ctx: EffectContext,
  defender: PlayerState,
  option: CancelDefenseOption,
): void {
  if (option.oncePerTurn) {
    if (option.sourceKind === 'channel') {
      defender.channelUsedThisTurn = true;
    } else if (option.sourceInstanceId) {
      defender.usedOncePerTurnIds.push(option.sourceInstanceId);
    }
  }

  const actionLabel =
    option.actionType === 'cancel_color_call'
      ? 'カラーコール'
      : option.actionType === 'cancel_attack'
        ? '攻撃'
        : 'バトル';

  if (option.costKind === 'reveal_own_color') {
    ctx.addLog(
      `🛡️【${option.sourceName}】裏のカラーカード1枚を表にし、相手の${actionLabel}を中止しました！`,
    );
    ctx.revealOneColorCard(defender.id);
  } else {
    ctx.addLog(
      `🛡️【${option.sourceName}】【${getCardDef(option.card.cardId).name}】をログに置き、${actionLabel}を中止しました！`,
    );
    ctx.sendOwnFieldCardToLogByEffect(defender.id, option.card);
  }
}

export function hasDeclarativeActions(def: CardDefinition | undefined): boolean {
  return Boolean(
    def?.abilities?.some((a) => Array.isArray(a.actions) && a.actions.length > 0),
  );
}

export function getDeclarativeDeckLevel(def: CardDefinition): number | undefined {
  for (const ab of def.abilities ?? []) {
    for (const act of ab.actions ?? []) {
      if (act.type === 'deck_level_override') {
        return act.level;
      }
    }
  }
  return undefined;
}

function matchesCardDefFilter(
  expr: CardFilterExpr | null | undefined,
  playingDef: CardDefinition,
  selfDef: CardDefinition,
): boolean {
  if (!expr) return true;
  if ('logic' in expr) {
    if (expr.logic === 'NOT') {
      return !matchesCardDefFilter(expr.child, playingDef, selfDef);
    }
    if (expr.children.length === 0) return true;
    return expr.logic === 'AND'
      ? expr.children.every((c) => matchesCardDefFilter(c, playingDef, selfDef))
      : expr.children.some((c) => matchesCardDefFilter(c, playingDef, selfDef));
  }
  switch (expr.field) {
    case 'type':
      return playingDef.type === expr.value;
    case 'tag':
      return playingDef.tags.includes(expr.value);
    case 'name':
      return playingDef.name === expr.value;
    case 'level':
      return compareNumber(playingDef.level, expr.op, expr.value);
    case 'color':
      return playingDef.colors.includes(expr.value);
    case 'same_tag_as_self': {
      const shared = selfDef.tags.some((t) => playingDef.tags.includes(t));
      return expr.value ? shared : !shared;
    }
    default:
      return true;
  }
}

export function buildDeclarativeEffectHandler(
  def: CardDefinition,
): CardEffectHandler | undefined {
  const abilities = (def.abilities ?? []).filter(
    (a) => Array.isArray(a.actions) && a.actions.length > 0,
  );
  if (abilities.length === 0) return undefined;

  const byTiming = (timing: CardAbility['timing']) =>
    abilities.filter((a) => a.timing === timing);

  const onPlayAbilities = byTiming('on_play');
  const onEventAbilities = byTiming('event');
  const onTriggerAbilities = byTiming('trigger');
  const onStandAbilities = byTiming('on_stand');
  const onColorCallAbilities = byTiming('on_color_call');
  const onBattleWinAbilities = byTiming('on_battle_win');
  const onBattleLoseAbilities = byTiming('on_battle_lose');
  const onTurnEndAbilities = byTiming('on_turn_end');
  const activateMainAbilities = byTiming('activate_main');
  const continuousAbilities = byTiming('continuous');

  const handler: CardEffectHandler = {};

  // 常在：コスト2枚分などの costValueFor を自動生成
  const costOverrides = continuousAbilities.flatMap((ab) =>
    (ab.actions ?? []).filter(
      (a): a is Extract<EffectAction, { type: 'cost_value_override' }> =>
        a.type === 'cost_value_override',
    ),
  );
  if (costOverrides.length > 0) {
    handler.costValueFor = (playingDef, selfDef) => {
      let best = 1;
      for (const ov of costOverrides) {
        if (matchesCardDefFilter(ov.playingCardFilter, playingDef, selfDef)) {
          best = Math.max(best, ov.value);
        }
      }
      return best;
    };
  }

  // バトル敗北時フック（敗北ライバーを下に置く／復活／デッキ上登場など）
  if (onBattleLoseAbilities.length > 0) {
    handler.onBattleLose = (
      ctx,
      loserPlayer,
      opp,
      loserCard,
      loserDef,
      isOppTurn,
      hostCard,
    ) => {
      let intercepted = false;
      for (const ab of onBattleLoseAbilities) {
        if (ab.oncePerTurn) {
          if (def.type === 'channel' && loserPlayer.channelUsedThisTurn) continue;
          if (
            hostCard &&
            loserPlayer.usedOncePerTurnIds.includes(hostCard.instanceId)
          ) {
            continue;
          }
        }
        for (const act of ab.actions ?? []) {
          if (act.type === 'stack_lost_liver_under') {
            if (act.opponentTurnOnly && !isOppTurn) continue;
            if (
              act.loserFilter &&
              !matchesCardFilter(
                act.loserFilter,
                loserCard,
                'field',
                loserPlayer.id,
                loserPlayer.id,
                hostCard?.instanceId,
                def,
              )
            ) {
              continue;
            }
            const underList =
              act.destination === 'channel'
                ? loserPlayer.channelUnderCards
                : (hostCard ?? loserPlayer.stage)?.underCards;
            if (!underList) continue;

            if (ab.oncePerTurn) {
              if (def.type === 'channel') loserPlayer.channelUsedThisTurn = true;
              else if (hostCard) loserPlayer.usedOncePerTurnIds.push(hostCard.instanceId);
            }
            underList.push(loserCard);
            intercepted = true;
            ctx.addLog(
              `【${def.name}】バトルで倒れた【${loserDef.name}】を下に置きました (${underList.length}枚)。`,
            );
            const th = act.threshold ?? 0;
            if (th > 0 && underList.length >= th) {
              const moved = underList.splice(0, underList.length);
              const clearTo = act.onReachClearTo ?? 'deck_bottom';
              if (
                act.includeSelfOnClear &&
                hostCard &&
                loserPlayer.stage?.instanceId === hostCard.instanceId
              ) {
                loserPlayer.stage = null;
                ctx.resetInstanceForLog(hostCard);
                if (clearTo === 'log') loserPlayer.log.push(hostCard);
                else loserPlayer.deck.push(hostCard);
              }
              for (const c of moved) {
                ctx.resetInstanceForLog(c);
                if (clearTo === 'log') loserPlayer.log.push(c);
                else loserPlayer.deck.push(c);
              }
              if (act.thenActions && act.thenActions.length > 0) {
                executeActionsList(
                  ctx,
                  loserPlayer,
                  opp,
                  act.thenActions,
                  ab.targetFilter,
                  def,
                  hostCard,
                );
              }
            }
          } else if (act.type === 'revive_lost_liver') {
            if (act.opponentTurnOnly && !isOppTurn) continue;
            if (
              act.loserFilter &&
              !matchesCardFilter(
                act.loserFilter,
                loserCard,
                'field',
                loserPlayer.id,
                loserPlayer.id,
                hostCard?.instanceId,
                def,
              )
            ) {
              continue;
            }
            if (loserPlayer.field.length >= 5) continue;
            if (ab.cost?.kind === 'send_self_to_log' && hostCard) {
              if (loserPlayer.stage?.instanceId === hostCard.instanceId) {
                loserPlayer.stage = null;
                ctx.resetInstanceForLog(hostCard);
                loserPlayer.log.push(hostCard);
              }
            }
            loserCard.orientation = act.orientation;
            loserPlayer.field.push(loserCard);
            intercepted = true;
            ctx.addLog(
              `【${def.name}】【${loserDef.name}】を${act.orientation === 'vertical' ? 'タテ' : 'ヨコ'}で復活させました！`,
            );
          } else {
            executeDeclarativeAbility(ctx, loserPlayer, opp, ab, def, hostCard);
          }
        }
      }
      return intercepted;
    };
  }

  if (onPlayAbilities.length > 0) {
    handler.onPlay = (ctx, me, opp, card, cardDef, targetId) => {
      for (const ab of onPlayAbilities) {
        executeDeclarativeAbility(ctx, me, opp, ab, cardDef, card, targetId);
      }
    };
  }

  if (onEventAbilities.length > 0) {
    handler.onEvent = (ctx, me, opp, cardDef, targetId) => {
      for (const ab of onEventAbilities) {
        executeDeclarativeAbility(ctx, me, opp, ab, cardDef, undefined, targetId);
      }
    };
  }

  if (onTriggerAbilities.length > 0) {
    handler.onTrigger = (ctx, owner, opp) => {
      for (const ab of onTriggerAbilities) {
        executeDeclarativeAbility(ctx, owner, opp, ab, def);
      }
    };
  }

  if (onStandAbilities.length > 0) {
    handler.onStand = (ctx, owner, opp, card) => {
      for (const ab of onStandAbilities) {
        executeDeclarativeAbility(ctx, owner, opp, ab, def, card);
      }
    };
  }

  if (onColorCallAbilities.length > 0) {
    handler.onColorCall = (ctx, me, opp, caller, callerDef) => {
      for (const ab of onColorCallAbilities) {
        if (ab.oncePerTurn && me.usedOncePerTurnIds.includes(caller.instanceId)) {
          continue;
        }
        const err = executeDeclarativeAbility(ctx, me, opp, ab, callerDef, caller);
        if (!err && ab.oncePerTurn) {
          me.usedOncePerTurnIds.push(caller.instanceId);
        }
      }
    };
  }

  if (onBattleWinAbilities.length > 0) {
    handler.onBattleWin = (ctx, me, opp, attacker, attackerDef) => {
      for (const ab of onBattleWinAbilities) {
        if (ab.oncePerTurn && me.usedOncePerTurnIds.includes(attacker.instanceId)) {
          continue;
        }
        const err = executeDeclarativeAbility(ctx, me, opp, ab, attackerDef, attacker);
        if (!err && ab.oncePerTurn) {
          me.usedOncePerTurnIds.push(attacker.instanceId);
        }
      }
    };
  }

  if (onTurnEndAbilities.length > 0) {
    handler.onTurnEnd = (ctx, owner, opp, card) => {
      for (const ab of onTurnEndAbilities) {
        executeDeclarativeAbility(ctx, owner, opp, ab, def, card);
      }
    };
  }

  if (activateMainAbilities.length > 0) {
    handler.hasActivateMain = true;
    handler.activateLabel = `${def.name} 起動メイン`;
    const runActivate = (
      ctx: EffectContext,
      me: PlayerState,
      opp: PlayerState,
      selfCard?: CardInstance,
      targetId?: string,
    ): string | null => {
      for (const ab of activateMainAbilities) {
        const err = executeDeclarativeAbility(
          ctx,
          me,
          opp,
          ab,
          def,
          selfCard,
          targetId,
        );
        if (err) return err;
      }
      return null;
    };
    if (def.type === 'channel') {
      handler.onActivateChannel = (ctx, me, opp, targetId) =>
        runActivate(ctx, me, opp, undefined, targetId);
    } else if (def.type === 'stage') {
      handler.onActivateStage = (ctx, me, opp, targetId) =>
        runActivate(ctx, me, opp, me.stage ?? undefined, targetId);
    } else if (def.type === 'liver') {
      handler.onActivateLiver = (ctx, me, opp, liver, targetId) =>
        runActivate(ctx, me, opp, liver, targetId);
    }
  }

  return handler;
}

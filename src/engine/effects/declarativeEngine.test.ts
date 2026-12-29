import { describe, expect, it } from 'vitest';
import type { CardFilterExpr, CardRecord, ConditionExpr } from '../cardAbilities.ts';
import { applyAction, createGameState } from '../gameEngine.ts';
import { CARD_DATABASE, recordToCardDef } from '../starterCards.ts';
import type { CardInstance, PlayerId } from '../types.ts';
import {
  evaluateCondition,
  getDeclarativeDeckLevel,
  matchesCardFilter,
} from './declarativeEngine.ts';
import {
  canCardActivateMain,
  getCardEffect,
  getFieldCardCostValue,
} from './index.ts';

function makeTestInstance(
  instanceId: string,
  cardId: string,
  owner: PlayerId,
): CardInstance {
  return {
    instanceId,
    cardId,
    owner,
    orientation: 'vertical',
    powerModifier: 0,
    playedTurn: 1,
    cantStandNextTurn: false,
    cantColorCallThisTurn: false,
    cantAttackThisTurn: false,
    cantBlockThisTurn: false,
    allColorsThisTurn: false,
    underCards: [],
  };
}

describe('declarativeEngine (AND/OR conditions, filters, and runtime)', () => {
  it('evaluates nested AND / OR / NOT card filters accurately', () => {
    const state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD01',
      p2DeckId: 'SD02',
      firstPlayer: 'p1',
    });
    const p1 = state.players.p1;

    const filter: CardFilterExpr = {
      logic: 'AND',
      children: [
        { field: 'owner', value: 'self' },
        { field: 'zone', value: 'field' },
        { field: 'tag', value: '#弾丸' },
        { logic: 'NOT', child: { field: 'name', value: '剣持刀也' } },
        {
          logic: 'OR',
          children: [
            { field: 'level', op: '==', value: 1 },
            { field: 'level', op: '==', value: 2 },
          ],
        },
      ],
    };

    // NJ-BP01-003: 家長むぎ Lv2 #弾丸 -> 一致するはず
    const mugi = makeTestInstance('test-mugi', 'NJ-BP01-003', 'p1');
    // NJ-BP01-006: 剣持刀也 Lv1 #弾丸 -> NOT(剣持刀也) で除外されるはず
    const kenmochi = makeTestInstance('test-kenmochi', 'NJ-BP01-006', 'p1');

    expect(matchesCardFilter(filter, mugi, 'field', p1.id, p1.id)).toBe(true);
    expect(matchesCardFilter(filter, kenmochi, 'field', p1.id, p1.id)).toBe(false);
    expect(matchesCardFilter(filter, mugi, 'hand', p1.id, p1.id)).toBe(false);
  });

  it('evaluates AND / OR / NOT activation conditions', () => {
    const state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD01',
      p2DeckId: 'SD02',
      firstPlayer: 'p1',
    });
    const me = state.players.p1;
    const opp = state.players.p2;

    const cond: ConditionExpr = {
      logic: 'AND',
      children: [
        { kind: 'hand_count', owner: 'self', op: '>=', value: 1 },
        {
          logic: 'OR',
          children: [
            { kind: 'all_colors_face_up', owner: 'opp' },
            { kind: 'niji_area_count', owner: 'self', op: '>=', value: 3 },
          ],
        },
      ],
    };

    expect(evaluateCondition(cond, me, opp)).toBe(false);

    // 相手カラーをすべて表にすると OR の片方が満たされ true になる
    for (const c of opp.colorLine) c.faceUp = true;
    expect(evaluateCondition(cond, me, opp)).toBe(true);
  });

  it('executes a custom declarative card effect without any TypeScript handler', () => {
    const customId = 'NJ-CUSTOM-TEST-001';
    const customRec: CardRecord = {
      cardNumber: customId,
      setCode: 'CUSTOM',
      product: 'テスト',
      rarity: 'N',
      type: 'LIVER',
      name: 'テスト宣言ライバー',
      cardClass: 'sol',
      level: 0,
      power: 4000,
      colors: ['R'],
      triggerColors: [],
      tags: ['#テスト'],
      text: '■【登場時】1枚引き、自分のライバーすべてのパワーを+2000。\n■【起動メイン】【ターン1回】相手のカラーカード1枚を表にする。',
      illustrator: null,
      deckRules: { upperLimit: 4, limitedSameTag: false, limitedTag: null },
      abilities: [
        {
          id: 'ab1',
          blockIndex: 0,
          timing: 'on_play',
          oncePerTurn: false,
          keywords: [],
          categories: ['draw', 'power_mod'],
          actions: [
            { type: 'draw', target: 'self', count: 1 },
            {
              type: 'power_mod',
              amount: 2000,
              scope: 'all',
              filter: {
                logic: 'AND',
                children: [
                  { field: 'owner', value: 'self' },
                  { field: 'type', value: 'liver' },
                ],
              },
            },
          ],
        },
        {
          id: 'ab2',
          blockIndex: 1,
          timing: 'activate_main',
          oncePerTurn: true,
          keywords: [],
          categories: ['color_control'],
          actions: [{ type: 'reveal_color', target: 'opp', count: 1 }],
        },
      ],
      source: 'custom',
    };

    CARD_DATABASE[customId] = recordToCardDef(customRec);
    try {
      expect(getCardEffect(customId)).toBeDefined();
      expect(canCardActivateMain(customId)).toBe(true);

      let state = createGameState({
        p1Name: 'P1',
        p2Name: 'P2',
        p1DeckId: 'SD01',
        p2DeckId: 'SD02',
        firstPlayer: 'p1',
      });
      state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }).state;
      state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }).state;
      const activeId = state.activePlayer;
      const me = state.players[activeId];

      const inst = makeTestInstance('custom-inst-1', customId, activeId);
      me.hand.push(inst);
      const handBefore = me.hand.length;

      const played = applyAction(state, {
        type: 'PLAY_CARD',
        playerId: activeId,
        cardInstanceId: inst.instanceId,
        costCardIds: [],
      });
      expect(played.ok).toBe(true);

      const meAfter = played.state.players[activeId];
      // 手札から1枚出して1枚ドローしたので枚数は同じ
      expect(meAfter.hand.length).toBe(handBefore);
      // 場に出た自身のパワーが +2000 されている
      const onField = meAfter.field.find((c) => c.instanceId === inst.instanceId);
      expect(onField?.powerModifier).toBe(2000);
    } finally {
      delete CARD_DATABASE[customId];
    }
  });

  it('enforces exact count when upTo is false vs allows fewer when upTo is true', () => {
    const exactId = 'NJ-CUSTOM-EXACT-3';
    const upToId = 'NJ-CUSTOM-UPTO-3';
    const makeEvent = (id: string, upTo: boolean): CardRecord => ({
      cardNumber: id,
      setCode: 'CUSTOM',
      product: 'テスト',
      rarity: 'N',
      type: 'EVENT',
      name: upTo ? '3枚まで除去' : 'ちょうど3枚除去',
      cardClass: 'sol',
      level: 0,
      power: null,
      colors: [],
      triggerColors: [],
      tags: [],
      text: upTo ? '相手のライバー3枚までをログに置く。' : '相手のライバー3枚をログに置く。',
      illustrator: null,
      deckRules: { upperLimit: 4, limitedSameTag: false, limitedTag: null },
      abilities: [
        {
          id: 'ab1',
          blockIndex: 0,
          timing: 'event',
          oncePerTurn: false,
          keywords: [],
          categories: ['removal'],
          actions: [
            {
              type: 'send_to_log',
              scope: 'pick_one',
              count: 3,
              upTo,
              filter: {
                logic: 'AND',
                children: [
                  { field: 'owner', value: 'opp' },
                  { field: 'type', value: 'liver' },
                ],
              },
            },
          ],
        },
      ],
      source: 'custom',
    });

    CARD_DATABASE[exactId] = recordToCardDef(makeEvent(exactId, false));
    CARD_DATABASE[upToId] = recordToCardDef(makeEvent(upToId, true));
    try {
      let state = createGameState({
        p1Name: 'P1',
        p2Name: 'P2',
        p1DeckId: 'SD01',
        p2DeckId: 'SD02',
        firstPlayer: 'p1',
      });
      state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }).state;
      state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }).state;
      const activeId = state.activePlayer;
      const oppId = activeId === 'p1' ? 'p2' : 'p1';

      // 相手フィールドに2枚だけ配置（3枚未満）
      state.players[oppId].field.push(
        makeTestInstance('opp-1', 'NJ-SD02-002', oppId),
        makeTestInstance('opp-2', 'NJ-SD02-003', oppId),
      );

      // 「まで」なし(upTo: false) は対象が3枚未満なので選択モーダルも出ず不発
      const evExact = makeTestInstance('ev-exact', exactId, activeId);
      state.players[activeId].hand.push(evExact);
      const resExact = applyAction(state, {
        type: 'PLAY_CARD',
        playerId: activeId,
        cardInstanceId: evExact.instanceId,
        costCardIds: [],
      });
      expect(resExact.ok).toBe(true);
      expect(resExact.state.pendingChoice).toBeNull();
      expect(resExact.state.players[oppId].field.length).toBe(2);

      // 「まで」あり(upTo: true) は2枚だけでも 0〜2 枚の複数選択モーダルが出る
      const evUpTo = makeTestInstance('ev-upto', upToId, activeId);
      resExact.state.players[activeId].hand.push(evUpTo);
      const resUpTo = applyAction(resExact.state, {
        type: 'PLAY_CARD',
        playerId: activeId,
        cardInstanceId: evUpTo.instanceId,
        costCardIds: [],
      });
      expect(resUpTo.ok).toBe(true);
      expect(resUpTo.state.pendingChoice?.kind).toBe('pick_multiple');
      expect(resUpTo.state.pendingChoice?.minSelect).toBe(0);
      expect(resUpTo.state.pendingChoice?.maxSelect).toBe(2);
    } finally {
      delete CARD_DATABASE[exactId];
      delete CARD_DATABASE[upToId];
    }
  });

  it('executes reveal_top_and_branch for matching and non-matching top 3 levels', () => {
    const revId = 'NJ-CUSTOM-REVEAL-BRANCH';
    const rec: CardRecord = {
      cardNumber: revId,
      setCode: 'CUSTOM',
      product: 'テスト',
      rarity: 'N',
      type: 'EVENT',
      name: 'テスト勝負師イベント',
      cardClass: 'sol',
      level: 0,
      power: null,
      colors: [],
      triggerColors: [],
      tags: [],
      text: 'デッキ上3枚を公開し、すべて同じLvなら2枚引き、それ以外なら1枚引く。',
      illustrator: null,
      deckRules: { upperLimit: 4, limitedSameTag: false, limitedTag: null },
      abilities: [
        {
          id: 'ab1',
          blockIndex: 0,
          timing: 'event',
          oncePerTurn: false,
          keywords: [],
          categories: ['draw'],
          actions: [
            {
              type: 'reveal_top_and_branch',
              count: 3,
              returnTo: 'bottom',
              check: 'all_same_level',
              thenActions: [{ type: 'draw', target: 'self', count: 2 }],
              elseActions: [{ type: 'draw', target: 'self', count: 1 }],
            },
          ],
        },
      ],
      source: 'custom',
    };

    CARD_DATABASE[revId] = recordToCardDef(rec);
    try {
      let state = createGameState({
        p1Name: 'P1',
        p2Name: 'P2',
        p1DeckId: 'SD01',
        p2DeckId: 'SD02',
        firstPlayer: 'p1',
      });
      state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }).state;
      state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }).state;
      const activeId = state.activePlayer;

      // ケース1: 上3枚をすべてLv0で揃える -> 2枚ドロー (手札: -1 + 2 = +1)
      state.players[activeId].deck.unshift(
        makeTestInstance('top-1', 'NJ-SD01-002', activeId),
        makeTestInstance('top-2', 'NJ-SD01-002', activeId),
        makeTestInstance('top-3', 'NJ-SD01-002', activeId),
      );
      const ev1 = makeTestInstance('ev-rev-1', revId, activeId);
      state.players[activeId].hand.push(ev1);
      const handBefore1 = state.players[activeId].hand.length;
      const res1 = applyAction(state, {
        type: 'PLAY_CARD',
        playerId: activeId,
        cardInstanceId: ev1.instanceId,
        costCardIds: [],
      });
      expect(res1.ok).toBe(true);
      expect(res1.state.players[activeId].hand.length).toBe(handBefore1 + 1);

      // ケース2: 上3枚のLvをバラバラにする -> elseActions (1枚ドロー: -1 + 1 = ±0)
      res1.state.players[activeId].deck.unshift(
        makeTestInstance('top-4', 'NJ-SD01-002', activeId), // Lv0
        makeTestInstance('top-5', 'NJ-SD01-004', activeId), // Lv1
        makeTestInstance('top-6', 'NJ-SD01-002', activeId), // Lv0
      );
      const ev2 = makeTestInstance('ev-rev-2', revId, activeId);
      res1.state.players[activeId].hand.push(ev2);
      const handBefore2 = res1.state.players[activeId].hand.length;
      const res2 = applyAction(res1.state, {
        type: 'PLAY_CARD',
        playerId: activeId,
        cardInstanceId: ev2.instanceId,
        costCardIds: [],
      });
      expect(res2.ok).toBe(true);
      expect(res2.state.players[activeId].hand.length).toBe(handBefore2);
    } finally {
      delete CARD_DATABASE[revId];
    }
  });

  it('handles declarative cancel_battle cleanly via pendingBlock', () => {
    const guardId = 'NJ-CUSTOM-GUARD-1';
    const guardRec: CardRecord = {
      cardNumber: guardId,
      setCode: 'CUSTOM',
      product: 'テスト',
      rarity: 'N',
      type: 'LIVER',
      name: 'テスト身代わり',
      cardClass: 'sol',
      level: 1,
      power: 3000,
      colors: ['R'],
      triggerColors: [],
      tags: [],
      text: '「テスト身代わり」以外の自分のライバーが攻撃された時、ヨコのこのカードをログに置いてもよい。こうした場合、このバトルを中止する。',
      illustrator: null,
      deckRules: { upperLimit: 4, limitedSameTag: false, limitedTag: null },
      abilities: [
        {
          id: 'ab1',
          blockIndex: 0,
          timing: 'on_attacked',
          oncePerTurn: false,
          keywords: [],
          categories: ['defense'],
          cost: { kind: 'send_self_to_log' },
          actions: [
            {
              type: 'cancel_battle',
              requireSelfHorizontal: true,
              triggerTargetFilter: {
                logic: 'NOT',
                child: { field: 'name', value: 'テスト身代わり' },
              },
            },
          ],
        },
      ],
      source: 'custom',
    };

    CARD_DATABASE[guardId] = recordToCardDef(guardRec);
    try {
      let state = createGameState({
        p1Name: 'P1',
        p2Name: 'P2',
        p1DeckId: 'SD01',
        p2DeckId: 'SD02',
        firstPlayer: 'p1',
      });
      state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }).state;
      state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }).state;
      state.phase = 'action';
      state.turn = 2;

      const attacker = makeTestInstance('atk-1', 'NJ-SD01-012', 'p1'); // 高パワー攻撃側
      const victim = makeTestInstance('vic-1', 'NJ-SD02-002', 'p2');
      victim.orientation = 'horizontal';
      const guard = makeTestInstance('grd-1', guardId, 'p2');
      guard.orientation = 'horizontal';

      state.players.p1.field.push(attacker);
      state.players.p2.field.push(victim, guard);

      // アタック宣言 -> 宣言的ガードが検出され pendingBlock が立つ
      const atkRes = applyAction(state, {
        type: 'ATTACK',
        playerId: 'p1',
        attackerId: attacker.instanceId,
        targetId: victim.instanceId,
      });
      expect(atkRes.ok).toBe(true);
      expect(atkRes.state.pendingBlock?.kind).toBe('attack');

      // 防御側が中止を選択 -> ガードがログへ送られ、バトル中止で被害者も無傷のまま
      const blkRes = applyAction(atkRes.state, {
        type: 'RESPOND_BLOCK',
        playerId: 'p2',
        blockerInstanceId: null,
        cancelWithCardId: guard.instanceId,
      });
      expect(blkRes.ok).toBe(true);
      expect(blkRes.state.pendingBlock).toBeNull();
      expect(blkRes.state.players.p2.field.some((c) => c.instanceId === victim.instanceId)).toBe(true);
      expect(blkRes.state.players.p2.field.some((c) => c.instanceId === guard.instanceId)).toBe(false);
      expect(blkRes.state.players.p2.log.some((c) => c.instanceId === guard.instanceId)).toBe(true);
    } finally {
      delete CARD_DATABASE[guardId];
    }
  });

  it('tracks under_card_count and triggers stack_under_and_trigger at threshold', () => {
    const stageId = 'NJ-CUSTOM-UNDER-STAGE';
    const stageRec: CardRecord = {
      cardNumber: stageId,
      setCode: 'CUSTOM',
      product: 'テスト',
      rarity: 'N',
      type: 'STAGE',
      name: 'テストチャージステージ',
      cardClass: 'sol',
      level: 1,
      power: null,
      colors: [],
      triggerColors: [],
      tags: [],
      text: '■【起動メイン】【ターン1回】自分のデッキの上から1枚をこのカードの下に置く。その後、このカードの下のカードが3枚以上の場合、このカードとそれらをデッキの下に置き、2枚引く。',
      illustrator: null,
      deckRules: { upperLimit: 4, limitedSameTag: false, limitedTag: null },
      abilities: [
        {
          id: 'ab1',
          blockIndex: 0,
          timing: 'activate_main',
          oncePerTurn: true,
          keywords: [],
          categories: ['under_card', 'draw'],
          actions: [
            {
              type: 'stack_under_and_trigger',
              source: 'deck_top',
              destination: 'self',
              count: 1,
              threshold: 3,
              onReachClearTo: 'deck_bottom',
              includeSelfOnClear: true,
              thenActions: [{ type: 'draw', target: 'self', count: 2 }],
            },
          ],
        },
      ],
      source: 'custom',
    };

    CARD_DATABASE[stageId] = recordToCardDef(stageRec);
    try {
      let state = createGameState({
        p1Name: 'P1',
        p2Name: 'P2',
        p1DeckId: 'SD01',
        p2DeckId: 'SD02',
        firstPlayer: 'p1',
      });
      state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }).state;
      state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }).state;
      const activeId = state.activePlayer;
      const stageInst = makeTestInstance('stg-1', stageId, activeId);
      // 既に下に2枚ある状態にする
      stageInst.underCards.push(
        makeTestInstance('u-1', 'NJ-SD01-002', activeId),
        makeTestInstance('u-2', 'NJ-SD01-003', activeId),
      );
      state.players[activeId].stage = stageInst;

      // under_card_count 条件の検証（現在2枚）
      expect(
        evaluateCondition(
          { kind: 'under_card_count', owner: 'self', target: 'stage', op: '>=', value: 3 },
          state.players[activeId],
          state.players[activeId === 'p1' ? 'p2' : 'p1'],
        ),
      ).toBe(false);
      expect(
        evaluateCondition(
          { kind: 'under_card_count', owner: 'self', target: 'stage', op: '==', value: 2 },
          state.players[activeId],
          state.players[activeId === 'p1' ? 'p2' : 'p1'],
        ),
      ).toBe(true);

      const handBefore = state.players[activeId].hand.length;
      // 起動メイン実行 -> 3枚目が入って達成！ステージ消滅＋2枚ドロー
      const res = applyAction(state, {
        type: 'ACTIVATE_STAGE',
        playerId: activeId,
      });
      expect(res.ok).toBe(true);
      expect(res.state.players[activeId].stage).toBeNull();
      expect(res.state.players[activeId].hand.length).toBe(handBefore + 2);
    } finally {
      delete CARD_DATABASE[stageId];
    }
  });

  it('executes conditional_branch and split_top_deck cleanly', () => {
    const condId = 'NJ-CUSTOM-COND-BRANCH';
    const splitId = 'NJ-CUSTOM-SPLIT-DECK';
    const condRec: CardRecord = {
      cardNumber: condId,
      setCode: 'CUSTOM',
      product: 'テスト',
      rarity: 'N',
      type: 'EVENT',
      name: 'テストニジエリア分岐',
      cardClass: 'sol',
      level: 0,
      power: null,
      colors: [],
      triggerColors: [],
      tags: [],
      text: 'ニジエリア5枚以上なら2枚引き、未満なら1枚引く。',
      illustrator: null,
      deckRules: { upperLimit: 4, limitedSameTag: false, limitedTag: null },
      abilities: [
        {
          id: 'ab1',
          blockIndex: 0,
          timing: 'event',
          oncePerTurn: false,
          keywords: [],
          categories: ['draw'],
          actions: [
            {
              type: 'conditional_branch',
              condition: { kind: 'niji_area_count', owner: 'self', op: '>=', value: 5 },
              thenActions: [{ type: 'draw', target: 'self', count: 2 }],
              elseActions: [{ type: 'draw', target: 'self', count: 1 }],
            },
          ],
        },
      ],
      source: 'custom',
    };
    const splitRec: CardRecord = {
      cardNumber: splitId,
      setCode: 'CUSTOM',
      product: 'テスト',
      rarity: 'N',
      type: 'EVENT',
      name: 'テストデッキ振分',
      cardClass: 'sol',
      level: 0,
      power: null,
      colors: [],
      triggerColors: [],
      tags: [],
      text: 'デッキ上3枚を見て1枚手札・1枚ログ・残り上。',
      illustrator: null,
      deckRules: { upperLimit: 4, limitedSameTag: false, limitedTag: null },
      abilities: [
        {
          id: 'ab1',
          blockIndex: 0,
          timing: 'event',
          oncePerTurn: false,
          keywords: [],
          categories: ['deck_search'],
          actions: [
            {
              type: 'split_top_deck',
              count: 3,
              handCount: 1,
              secondDest: 'log',
              restDest: 'top',
            },
          ],
        },
      ],
      source: 'custom',
    };

    CARD_DATABASE[condId] = recordToCardDef(condRec);
    CARD_DATABASE[splitId] = recordToCardDef(splitRec);
    try {
      let state = createGameState({
        p1Name: 'P1',
        p2Name: 'P2',
        p1DeckId: 'SD01',
        p2DeckId: 'SD02',
        firstPlayer: 'p1',
      });
      state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }).state;
      state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }).state;
      const activeId = state.activePlayer;

      // ニジエリア0枚 -> elseActions(1枚ドロー)
      const ev1 = makeTestInstance('ev-c1', condId, activeId);
      state.players[activeId].hand.push(ev1);
      const hand1 = state.players[activeId].hand.length;
      const res1 = applyAction(state, {
        type: 'PLAY_CARD',
        playerId: activeId,
        cardInstanceId: ev1.instanceId,
        costCardIds: [],
      });
      expect(res1.ok).toBe(true);
      expect(res1.state.players[activeId].hand.length).toBe(hand1);

      // split_top_deck -> 3枚から選ぶモーダルが出る
      const ev2 = makeTestInstance('ev-s1', splitId, activeId);
      res1.state.players[activeId].hand.push(ev2);
      const res2 = applyAction(res1.state, {
        type: 'PLAY_CARD',
        playerId: activeId,
        cardInstanceId: ev2.instanceId,
        costCardIds: [],
      });
      expect(res2.ok).toBe(true);
      expect(res2.state.pendingChoice?.cards.length).toBe(3);

      // 1枚選択して解決 -> 手札+1, ログ+1, 残り1枚がデッキ上
      const pickId = res2.state.pendingChoice!.cards[0]!.instanceId;
      const logBefore = res2.state.players[activeId].log.length;
      const res3 = applyAction(res2.state, {
        type: 'RESOLVE_CHOICE',
        playerId: activeId,
        selectedIds: [pickId],
      });
      expect(res3.ok).toBe(true);
      expect(res3.state.players[activeId].hand.some((c) => c.instanceId === pickId)).toBe(true);
      expect(res3.state.players[activeId].log.length).toBe(logBefore + 1);
    } finally {
      delete CARD_DATABASE[condId];
      delete CARD_DATABASE[splitId];
    }
  });

  it('evaluates cost_value_override and deck_level_override declaratively', () => {
    const cost2Id = 'NJ-CUSTOM-COST2';
    const lv3Id = 'NJ-CUSTOM-DECKLV3';
    const cost2Rec: CardRecord = {
      cardNumber: cost2Id,
      setCode: 'CUSTOM',
      product: 'テスト',
      rarity: 'N',
      type: 'LIVER',
      name: 'テスト2枚コスト',
      cardClass: 'sol',
      level: 1,
      power: 4000,
      colors: ['R'],
      triggerColors: [],
      tags: ['#弾丸'],
      text: '同じ#を持つイベント発動時2枚分のコストにできる。',
      illustrator: null,
      deckRules: { upperLimit: 4, limitedSameTag: false, limitedTag: null },
      abilities: [
        {
          id: 'ab1',
          blockIndex: 0,
          timing: 'continuous',
          oncePerTurn: false,
          keywords: [],
          categories: [],
          actions: [
            {
              type: 'cost_value_override',
              value: 2,
              playingCardFilter: {
                logic: 'AND',
                children: [
                  { field: 'type', value: 'event' },
                  { field: 'same_tag_as_self', value: true },
                ],
              },
            },
          ],
        },
      ],
      source: 'custom',
    };
    const lv3Rec: CardRecord = {
      ...cost2Rec,
      cardNumber: lv3Id,
      name: 'テストデッキLv3',
      level: 1,
      abilities: [
        {
          id: 'ab1',
          blockIndex: 0,
          timing: 'continuous',
          oncePerTurn: false,
          keywords: [],
          categories: [],
          actions: [{ type: 'deck_level_override', level: 3 }],
        },
      ],
    };

    CARD_DATABASE[cost2Id] = recordToCardDef(cost2Rec);
    CARD_DATABASE[lv3Id] = recordToCardDef(lv3Rec);
    try {
      const selfDef = CARD_DATABASE[cost2Id]!;
      // NJ-BP01-027: #弾丸イベント
      const matchingEvent = { ...selfDef, id: 'EV-1', type: 'event' as const, tags: ['#弾丸'] };
      const otherEvent = { ...selfDef, id: 'EV-2', type: 'event' as const, tags: ['#JK'] };
      const liverCard = { ...selfDef, id: 'LV-1', type: 'liver' as const, tags: ['#弾丸'] };

      expect(getFieldCardCostValue(matchingEvent, selfDef)).toBe(2);
      expect(getFieldCardCostValue(otherEvent, selfDef)).toBe(1);
      expect(getFieldCardCostValue(liverCard, selfDef)).toBe(1);
      expect(getDeclarativeDeckLevel(CARD_DATABASE[lv3Id]!)).toBe(3);
    } finally {
      delete CARD_DATABASE[cost2Id];
      delete CARD_DATABASE[lv3Id];
    }
  });
});

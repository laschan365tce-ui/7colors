import { describe, expect, it } from 'vitest';
import { applyAction, createGameState, getVisibleState } from './gameEngine.ts';
import { getCardDef, STARTER_DECKS } from './starterCards.ts';

function fixedRng(): () => number {
  let seed = 42;
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

import type { CardInstance } from './types.ts';

function makeInstance(
  instanceId: string,
  cardId: string,
  owner: 'p1' | 'p2',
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

describe('NIJISANJI 7 Colors Card Game Engine (Real 64 Cards)', () => {
  it('スターターデッキ4種がすべてちょうど50枚・同一クラス・同名4枚以内で構成されている', () => {
    for (const deck of STARTER_DECKS) {
      let total = 0;
      for (const entry of deck.cards) {
        expect(entry.count).toBeLessThanOrEqual(4);
        const def = getCardDef(entry.cardId);
        expect(def.cardClass).toBe(deck.cardClass);
        total += entry.count;
      }
      expect(total).toBe(50);
    }
  });

  it('先攻は初期手札5枚、後攻は初期手札7枚で開始し、カラーラインは7枚裏向き', () => {
    const state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD01',
      p2DeckId: 'SD04',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });

    expect(state.phase).toBe('mulligan');
    expect(state.players.p1.hand.length).toBe(5);
    expect(state.players.p2.hand.length).toBe(7);
    expect(state.players.p1.deck.length).toBe(45);
    expect(state.players.p2.deck.length).toBe(43);
    expect(state.players.p1.colorLine.length).toBe(7);
    expect(state.players.p1.colorLine.every((c) => !c.faceUp)).toBe(true);
  });

  it('マリガンで手札を引き直しても先攻5枚・後攻7枚を維持し、両者完了で先攻1ターン目のメインフェイズへ', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD01',
      p2DeckId: 'SD02',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });

    state = applyAction(
      state,
      { type: 'MULLIGAN', playerId: 'p1', redraw: true },
      fixedRng(),
    ).state;
    expect(state.players.p1.hand.length).toBe(5);
    expect(state.phase).toBe('mulligan');

    state = applyAction(
      state,
      { type: 'MULLIGAN', playerId: 'p2', redraw: false },
      fixedRng(),
    ).state;
    expect(state.players.p2.hand.length).toBe(7);
    expect(state.turn).toBe(1);
    expect(state.activePlayer).toBe('p1');
    expect(state.phase).toBe('main');
  });

  it('先攻1ターン目はアクションフェイズがスキップされ、後攻1ターン目はアクションフェイズを実行できる', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD01',
      p2DeckId: 'SD04',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });

    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }).state;

    state = applyAction(state, { type: 'NEXT_PHASE', playerId: 'p1' }).state;
    expect(state.phase).toBe('set');

    state = applyAction(state, { type: 'SKIP_SET', playerId: 'p1' }).state;
    expect(state.turn).toBe(2);
    expect(state.activePlayer).toBe('p2');
    expect(state.phase).toBe('main');
    expect(state.players.p2.hand.length).toBe(7);

    state = applyAction(state, { type: 'NEXT_PHASE', playerId: 'p2' }).state;
    expect(state.phase).toBe('action');
  });

  it('2ターン目以降のスタートフェイズで手札が5枚になるまで補充され、ヨコのライバーがタテに戻る', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD01',
      p2DeckId: 'SD04',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }).state;

    state.players.p1.hand = state.players.p1.hand.slice(0, 2);
    const resting = makeInstance('p1-test-1', 'NJ-SD01-006', 'p1');
    resting.orientation = 'horizontal';
    state.players.p1.field.push(resting);

    state = applyAction(state, { type: 'NEXT_PHASE', playerId: 'p1' }).state;
    state = applyAction(state, { type: 'SKIP_SET', playerId: 'p1' }).state;
    state = applyAction(state, { type: 'NEXT_PHASE', playerId: 'p2' }).state;
    state = applyAction(state, { type: 'NEXT_PHASE', playerId: 'p2' }).state;
    state = applyAction(state, { type: 'SKIP_SET', playerId: 'p2' }).state;

    expect(state.turn).toBe(3);
    expect(state.activePlayer).toBe('p1');
    expect(state.players.p1.hand.length).toBe(5);
    expect(state.players.p1.field[0]!.orientation).toBe('vertical');
  });

  it('カラーコール時に相手ブロッカーが割り込んでバトルし、防御側が敗北する', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD01',
      p2DeckId: 'SD03',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }).state;
    state = applyAction(state, { type: 'NEXT_PHASE', playerId: 'p1' }).state;
    state = applyAction(state, { type: 'SKIP_SET', playerId: 'p1' }).state;
    state = applyAction(state, { type: 'NEXT_PHASE', playerId: 'p2' }).state;

    // P1にブロッカー(静凛 P3000)、P2に本間ひまわりLv7 (P12000, 全7色)
    state.players.p1.field.push(makeInstance('p1-blk', 'NJ-SD01-002', 'p1'));
    state.players.p2.field.push(makeInstance('p2-himawari', 'NJ-SD03-009', 'p2'));

    const targetCC = state.players.p1.colorLine[0]!;
    const callRes = applyAction(state, {
      type: 'COLOR_CALL',
      playerId: 'p2',
      callerId: 'p2-himawari',
      targetColorCardId: targetCC.id,
    });
    expect(callRes.ok).toBe(true);
    expect(callRes.state.pendingBlock).not.toBeNull();

    // P1がブロッカーでブロック宣言
    const blkRes = applyAction(callRes.state, {
      type: 'RESPOND_BLOCK',
      playerId: 'p1',
      blockerInstanceId: 'p1-blk',
    });
    expect(blkRes.ok).toBe(true);
    expect(blkRes.state.pendingBlock).toBeNull();
    // 静凛は撃破され、カラーコールは中止されている
    expect(blkRes.state.players.p1.field.length).toBe(0);
    expect(blkRes.state.players.p2.nijiArea.length).toBe(0);
  });

  it('カラーコールで7色揃うと勝利する（全7色持ちの本間ひまわりLv7）', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD01',
      p2DeckId: 'SD03',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }).state;
    state = applyAction(state, { type: 'NEXT_PHASE', playerId: 'p1' }).state;
    state = applyAction(state, { type: 'SKIP_SET', playerId: 'p1' }).state;
    state = applyAction(state, { type: 'NEXT_PHASE', playerId: 'p2' }).state;

    state.players.p2.field.push(makeInstance('p2-finisher', 'NJ-SD03-009', 'p2'));
    const taken = state.players.p1.colorLine.splice(0, 6);
    state.players.p2.nijiArea.push(...taken);

    const lastColorCard = state.players.p1.colorLine[0]!;
    const res = applyAction(state, {
      type: 'COLOR_CALL',
      playerId: 'p2',
      callerId: 'p2-finisher',
      targetColorCardId: lastColorCard.id,
    });

    expect(res.ok).toBe(true);
    expect(res.state.players.p2.nijiArea.length).toBe(7);
    expect(res.state.winner).toBe('p2');
    expect(res.state.phase).toBe('gameover');
  });

  it('葛葉チャンネルの起動メイン効果で山札上から1枚ログへ送れる', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD02',
      p2DeckId: 'SD01',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }).state;

    const beforeDeck = state.players.p1.deck.length;
    const res = applyAction(state, { type: 'ACTIVATE_CHANNEL', playerId: 'p1' });
    expect(res.ok).toBe(true);
    expect(res.state.players.p1.deck.length).toBe(beforeDeck - 1);
    expect(res.state.players.p1.log.length).toBe(1);
    expect(res.state.players.p1.channelUsedThisTurn).toBe(true);
  });

  it('getVisibleStateで相手の手札と裏向きカラーカードの色が秘匿される', () => {
    const state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD01',
      p2DeckId: 'SD04',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });

    const p1View = getVisibleState(state, 'p1');
    expect(p1View.players.p1.hand.every((c) => c.cardId !== null)).toBe(true);
    expect(p1View.players.p2.hand.every((c) => c.cardId === null)).toBe(true);
    expect(p1View.players.p2.colorLine.every((c) => c.color === null)).toBe(true);
  });

  it('BP01: 学園の校章で全色付与されたライバーはどのカラーカードでもカラーコール成功する', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD03',
      p2DeckId: 'SD01',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }).state;
    // P2の1ターン目へ
    state = applyAction(state, { type: 'NEXT_PHASE', playerId: 'p1' }).state;
    state = applyAction(state, { type: 'SKIP_SET', playerId: 'p1' }).state;

    // P2のチャンネルを皇れお(#学園)にして学園の校章を発動
    state.players.p2.channel = getCardDef('NJ-BP01-061');
    state.players.p2.field.push(makeInstance('p2-gakuen', 'NJ-BP01-070', 'p2')); // 無色Lv0
    state.players.p2.hand.push(makeInstance('p2-badge', 'NJ-BP01-087', 'p2'));
    const costCard = state.players.p2.hand[0]!;

    const playRes = applyAction(state, {
      type: 'PLAY_CARD',
      playerId: 'p2',
      cardInstanceId: 'p2-badge',
      costCardIds: [costCard.instanceId],
      targetInstanceId: 'p2-gakuen',
    });
    expect(playRes.ok).toBe(true);
    expect(playRes.state.players.p2.field[0]!.allColorsThisTurn).toBe(true);

    const actState = applyAction(playRes.state, {
      type: 'NEXT_PHASE',
      playerId: 'p2',
    }).state;
    const callRes = applyAction(actState, {
      type: 'COLOR_CALL',
      playerId: 'p2',
      callerId: 'p2-gakuen',
      targetColorCardId: actState.players.p1.colorLine[0]!.id,
    });
    expect(callRes.ok).toBe(true);
    expect(callRes.state.players.p2.nijiArea.length).toBe(1);
  });

  it('BP01: 学園の保健室が相手ターン中にバトル破壊された#学園ライバーをヨコで即復活させる', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD03',
      p2DeckId: 'SD01',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }).state;
    state = applyAction(state, { type: 'NEXT_PHASE', playerId: 'p1' }).state;
    state = applyAction(state, { type: 'SKIP_SET', playerId: 'p1' }).state;
    state = applyAction(state, { type: 'NEXT_PHASE', playerId: 'p2' }).state;

    // P1に学園の保健室＋ヨコの城瀬いすみ(P3000)、P2に樋口楓(P12000)
    state.players.p1.stage = makeInstance('p1-infirmary', 'NJ-BP01-089', 'p1');
    const isumi = makeInstance('p1-isumi', 'NJ-BP01-070', 'p1');
    isumi.orientation = 'horizontal';
    state.players.p1.field.push(isumi);
    state.players.p2.field.push(makeInstance('p2-kaede', 'NJ-SD01-013', 'p2'));

    const res = applyAction(state, {
      type: 'ATTACK',
      playerId: 'p2',
      attackerId: 'p2-kaede',
      targetId: 'p1-isumi',
    });
    expect(res.ok).toBe(true);
    expect(res.state.players.p1.stage).toBeNull();
    expect(res.state.players.p1.field.length).toBe(1);
    expect(res.state.players.p1.field[0]!.orientation).toBe('horizontal');
  });

  it('起動メイン: 剣持刀也CH・皇れおCH・イブラヒムCH・レイン起動メインがすべて正常発動する', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD01',
      p2DeckId: 'SD02',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }).state;

    // 1. 剣持刀也CH (NJ-BP01-001) -> モーダルで#弾丸ライバー選択
    const s1 = structuredClone(state);
    s1.players.p1.channel = getCardDef('NJ-BP01-001');
    s1.players.p1.field.push(makeInstance('k1', 'NJ-BP01-005', 'p1')); // 剣持 P3000
    s1.players.p1.field.push(makeInstance('m1', 'NJ-BP01-004', 'p1')); // 家長むぎ #弾丸 P6000
    const r1a = applyAction(s1, { type: 'ACTIVATE_CHANNEL', playerId: 'p1' });
    expect(r1a.ok).toBe(true);
    expect(r1a.state.pendingChoice?.kind).toBe('pick_from_cards');
    const r1 = applyAction(r1a.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: ['m1'],
    });
    expect(r1.ok).toBe(true);
    expect(r1.state.pendingChoice).toBeNull();
    expect(r1.state.players.p1.field[0]!.powerModifier).toBe(6000);
    expect(r1.state.players.p1.field[1]!.orientation).toBe('horizontal');

    // 2. 皇れおCH (NJ-BP01-061) -> モーダルで手札1枚選択
    const s2 = structuredClone(state);
    s2.players.p1.channel = getCardDef('NJ-BP01-061');
    const r2a = applyAction(s2, { type: 'ACTIVATE_CHANNEL', playerId: 'p1' });
    expect(r2a.ok).toBe(true);
    expect(r2a.state.pendingChoice?.kind).toBe('pick_from_hand');
    const r2 = applyAction(r2a.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: [s2.players.p1.hand[0]!.instanceId],
    });
    expect(r2.ok).toBe(true);
    expect(r2.state.pendingChoice).toBeNull();
    expect(r2.state.players.p2.colorLine.some((c) => c.faceUp)).toBe(true);

    // 3. イブラヒムCH (NJ-BP01-031)
    const s3 = structuredClone(state);
    s3.players.p1.channel = getCardDef('NJ-BP01-031');
    s3.players.p1.hand.push(makeInstance('stg1', 'NJ-BP01-060', 'p1'));
    const r3 = applyAction(s3, { type: 'ACTIVATE_CHANNEL', playerId: 'p1' });
    expect(r3.ok).toBe(true);
    expect(r3.state.players.p1.stage?.cardId).toBe('NJ-BP01-060');

    // 4. レイン・パターソン (NJ-BP01-052) 起動メイン -> モーダルで相手ライバー選択
    const s4 = structuredClone(state);
    s4.players.p1.field.push(makeInstance('rain1', 'NJ-BP01-052', 'p1'));
    s4.players.p2.field.push(makeInstance('opp-blk', 'NJ-SD02-002', 'p2'));
    // 山札上3枚をすべてLv3 (舞元啓介=デッキ内Lv3扱い含む) に揃えて同Lv確定
    s4.players.p1.deck.push(
      makeInstance('d1', 'NJ-BP01-048', 'p1'),
      makeInstance('d2', 'NJ-BP01-038', 'p1'),
      makeInstance('d3', 'NJ-BP01-052', 'p1'),
    );
    const r4a = applyAction(s4, {
      type: 'ACTIVATE_LIVER',
      playerId: 'p1',
      instanceId: 'rain1',
    });
    expect(r4a.ok).toBe(true);
    expect(r4a.state.pendingChoice?.kind).toBe('pick_from_cards');
    const r4 = applyAction(r4a.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: ['opp-blk'],
    });
    expect(r4.ok).toBe(true);
    expect(r4.state.pendingChoice).toBeNull();
    expect(r4.state.players.p2.field[0]!.cantBlockThisTurn).toBe(true);
    expect(r4.state.players.p1.usedOncePerTurnIds).toContain('rain1');
  });

  it('汎用選択モーダル: 掴み取るためのステージで3枚選択→公開→順番指定→手札トップ置き＆相手秘匿が正しく動く', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD04',
      p2DeckId: 'SD01',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }).state;

    state.players.p1.channel = getCardDef('NJ-BP01-091');
    state.players.p1.stage = makeInstance('stg-tokui', 'NJ-BP01-119', 'p1');
    // デッキ上に3枚仕込む: cA(#特異性), cB(#特異性), cC(他)
    state.players.p1.deck.push(
      makeInstance('top-cC', 'NJ-SD04-002', 'p1'),
      makeInstance('top-cB', 'NJ-BP01-101', 'p1'),
      makeInstance('top-cA', 'NJ-BP01-097', 'p1'),
    );

    // 起動 -> Step1: 3枚から1枚選ぶモーダル
    const r1 = applyAction(state, { type: 'ACTIVATE_STAGE', playerId: 'p1' });
    expect(r1.ok).toBe(true);
    expect(r1.state.pendingChoice?.kind).toBe('pick_from_cards');
    expect(r1.state.pendingChoice?.cards.length).toBe(3);
    // 相手視点では選択肢カードが秘匿されている
    expect(getVisibleState(r1.state, 'p2').pendingChoice?.cards.length).toBe(0);

    // Step1 解決: top-cB を選んで公開＆手札へ -> Step2: 残り2枚の順番指定
    const r2 = applyAction(r1.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: ['top-cB'],
    });
    expect(r2.ok).toBe(true);
    expect(r2.state.lastReveal?.cardIds).toEqual(['NJ-BP01-101']);
    expect(r2.state.players.p1.hand.some((c) => c.instanceId === 'top-cB')).toBe(true);
    expect(r2.state.pendingChoice?.kind).toBe('order_cards');
    expect(r2.state.pendingChoice?.cards.length).toBe(2);

    // Step2 解決: top-cC を1番上、top-cA を2番目にしてデッキ上へ -> Step3: 手札から1枚選ぶ
    const r3 = applyAction(r2.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: ['top-cC', 'top-cA'],
    });
    expect(r3.ok).toBe(true);
    expect(r3.state.pendingChoice?.kind).toBe('pick_from_hand');
    const deckLenAfterOrder = r3.state.players.p1.deck.length;
    expect(r3.state.players.p1.deck[deckLenAfterOrder - 1]!.instanceId).toBe('top-cC');
    expect(r3.state.players.p1.deck[deckLenAfterOrder - 2]!.instanceId).toBe('top-cA');

    // Step3 解決: 先ほど拾った top-cB を一番上へ戻す
    const r4 = applyAction(r3.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: ['top-cB'],
    });
    expect(r4.ok).toBe(true);
    expect(r4.state.pendingChoice).toBeNull();
    expect(r4.state.players.p1.deck[r4.state.players.p1.deck.length - 1]!.instanceId).toBe(
      'top-cB',
    );
  });

  it('カードをプレイすると logs に kind=play・cardId・支払ったコストの costCardIds が記録される', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD01',
      p2DeckId: 'SD02',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }, fixedRng()).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }, fixedRng()).state;

    // SD01からLv1ライバー + コスト用カードを明示的に手札へ配置
    const sd01 = STARTER_DECKS.find((d) => d.id === 'SD01')!;
    const lv1Id = sd01.cards.find((c) => {
      const d = getCardDef(c.cardId);
      return d.type === 'liver' && d.level === 1;
    })!.cardId;
    const costId = sd01.cards.find((c) => getCardDef(c.cardId).level === 0)!.cardId;
    const lv1Card = makeInstance('play-lv1', lv1Id, 'p1');
    const costCard = makeInstance('play-cost', costId, 'p1');
    state.players.p1.hand = [lv1Card, costCard];

    const res = applyAction(
      state,
      {
        type: 'PLAY_CARD',
        playerId: 'p1',
        cardInstanceId: 'play-lv1',
        costCardIds: ['play-cost'],
      },
      fixedRng(),
    );
    expect(res.ok).toBe(true);

    const visible = getVisibleState(res.state, 'p2');
    const playLog = visible.logs.find((l) => l.kind === 'play' && l.cardId === lv1Id);
    expect(playLog).toBeDefined();
    expect(playLog?.playerId).toBe('p1');
    expect(playLog?.costCardIds).toEqual([costId]);
    expect(playLog?.message).toContain(getCardDef(lv1Id).name);
    expect(playLog?.message).toContain(getCardDef(costId).name);
  });

  it('NJ-BP01-036 (イブラヒム Lv0): 上3枚がすべてLv3(舞元Lv5含む)なら場に残り、Lv3以外があればログへ送られる', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD02',
      p2DeckId: 'SD01',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }, fixedRng()).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }, fixedRng()).state;

    // すべてLv3（NJ-BP01-048 舞元啓介はデッキでLv3扱い）
    state.players.p1.deck.push(
      makeInstance('d1', 'NJ-BP01-037', 'p1'), // Lv3
      makeInstance('d2', 'NJ-BP01-048', 'p1'), // Lv5 -> デッキではLv3扱い
      makeInstance('d3', 'NJ-BP01-047', 'p1'), // Lv3
    );
    state.players.p1.hand = [makeInstance('ibu0-ok', 'NJ-BP01-036', 'p1')];
    const rOk = applyAction(state, {
      type: 'PLAY_CARD',
      playerId: 'p1',
      cardInstanceId: 'ibu0-ok',
      costCardIds: [],
    });
    expect(rOk.ok).toBe(true);
    expect(rOk.state.players.p1.field.some((c) => c.instanceId === 'ibu0-ok')).toBe(true);

    // Lv1が混ざる場合はログへ
    rOk.state.players.p1.deck.push(
      makeInstance('d4', 'NJ-BP01-037', 'p1'), // Lv3
      makeInstance('d5', 'NJ-BP01-051', 'p1'), // Lv1
      makeInstance('d6', 'NJ-BP01-047', 'p1'), // Lv3
    );
    rOk.state.players.p1.hand = [makeInstance('ibu0-ng', 'NJ-BP01-036', 'p1')];
    const rNg = applyAction(rOk.state, {
      type: 'PLAY_CARD',
      playerId: 'p1',
      cardInstanceId: 'ibu0-ng',
      costCardIds: [],
    });
    expect(rNg.ok).toBe(true);
    expect(rNg.state.players.p1.field.some((c) => c.instanceId === 'ibu0-ng')).toBe(false);
    expect(rNg.state.players.p1.log.some((c) => c.instanceId === 'ibu0-ng')).toBe(true);
  });

  it('NJ-BP01-051 (レイン・パターソン Lv1): 上3枚がすべてLv3なら1ドロー＆パワー+4000', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD02',
      p2DeckId: 'SD01',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }, fixedRng()).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }, fixedRng()).state;

    state.players.p1.deck.push(
      makeInstance('d1', 'NJ-BP01-037', 'p1'),
      makeInstance('d2', 'NJ-BP01-048', 'p1'), // デッキLv3扱い
      makeInstance('d3', 'NJ-BP01-056', 'p1'), // Lv3イベント
    );
    state.players.p1.hand = [
      makeInstance('lain1', 'NJ-BP01-051', 'p1'),
      makeInstance('cost1', 'NJ-SD02-002', 'p1'),
    ];
    const res = applyAction(state, {
      type: 'PLAY_CARD',
      playerId: 'p1',
      cardInstanceId: 'lain1',
      costCardIds: ['cost1'],
    });
    expect(res.ok).toBe(true);
    const played = res.state.players.p1.field.find((c) => c.instanceId === 'lain1');
    expect(played).toBeDefined();
    expect(played!.powerModifier).toBe(4000);
    expect(res.state.players.p1.hand.length).toBe(1); // 1ドロー
  });

  it('NJ-BP01-047 (舞元啓介 Lv3): 手札1枚をログに置いて上3枚から同じ#をサーチ', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD02',
      p2DeckId: 'SD01',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }, fixedRng()).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }, fixedRng()).state;

    state.players.p1.deck.push(
      makeInstance('top1', 'NJ-SD02-010', 'p1'), // #勝負師なし
      makeInstance('top2', 'NJ-BP01-056', 'p1'), // #勝負師 #益荒男
      makeInstance('top3', 'NJ-SD02-006', 'p1'), // タグなし
    );
    state.players.p1.hand = [
      makeInstance('maimoto3', 'NJ-BP01-047', 'p1'),
      makeInstance('c1', 'NJ-SD02-002', 'p1'),
      makeInstance('c2', 'NJ-SD02-003', 'p1'),
      makeInstance('c3', 'NJ-SD02-004', 'p1'),
      makeInstance('discard-me', 'NJ-SD02-006', 'p1'),
    ];
    const r1 = applyAction(state, {
      type: 'PLAY_CARD',
      playerId: 'p1',
      cardInstanceId: 'maimoto3',
      costCardIds: ['c1', 'c2', 'c3'],
    });
    expect(r1.ok).toBe(true);
    expect(r1.state.pendingChoice?.kind).toBe('pick_from_hand');

    const r2 = applyAction(r1.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: ['discard-me'],
    });
    expect(r2.ok).toBe(true);
    expect(r2.state.pendingChoice?.kind).toBe('pick_from_cards');
    expect(r2.state.pendingChoice?.eligibleIds).toEqual(['top2']);

    const r3 = applyAction(r2.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: ['top2'],
    });
    expect(r3.ok).toBe(true);
    expect(r3.state.players.p1.hand.some((c) => c.instanceId === 'top2')).toBe(true);
    expect(r3.state.pendingChoice?.kind).toBe('order_cards');

    const r4 = applyAction(r3.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: ['top1', 'top3'],
    });
    expect(r4.ok).toBe(true);
    expect(r4.state.pendingChoice).toBeNull();
  });

  it('NJ-BP01-056 (勝負師の祈り): 上3枚からLv3以下#勝負師を登場させ、残りをデッキの上か下に置いた後に登場時効果が発動する', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD02',
      p2DeckId: 'SD01',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }, fixedRng()).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }, fixedRng()).state;

    // デッキの下の方にもLv3を1枚置いておき、残りのLv3 2枚をデッキの上に置くことでレイン(Lv1)の登場時が成功するコンボを検証
    state.players.p1.deck.push(
      makeInstance('under-lv3', 'NJ-BP01-037', 'p1'), // 上から4枚目: Lv3
      makeInstance('top-a', 'NJ-BP01-048', 'p1'), // Lv5 (デッキではLv3扱い・#勝負師)
      makeInstance('top-b', 'NJ-BP01-037', 'p1'), // Lv3 #勝負師
      makeInstance('top-c', 'NJ-BP01-051', 'p1'), // Lv1 レイン・パターソン #勝負師
    );
    state.players.p1.hand = [
      makeInstance('prayer', 'NJ-BP01-056', 'p1'),
      makeInstance('c1', 'NJ-SD02-002', 'p1'),
      makeInstance('c2', 'NJ-SD02-003', 'p1'),
      makeInstance('c3', 'NJ-SD02-004', 'p1'),
    ];

    const r1 = applyAction(state, {
      type: 'PLAY_CARD',
      playerId: 'p1',
      cardInstanceId: 'prayer',
      costCardIds: ['c1', 'c2', 'c3'],
    });
    expect(r1.ok).toBe(true);
    expect(r1.state.pendingChoice?.kind).toBe('pick_from_cards');
    // NJ-BP01-048 (デッキLv3扱い) も登場候補に含まれる
    expect(r1.state.pendingChoice?.eligibleIds).toEqual(
      expect.arrayContaining(['top-a', 'top-b', 'top-c']),
    );

    // レイン・パターソン (top-c) を登場させる
    const r2 = applyAction(r1.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: ['top-c'],
    });
    expect(r2.ok).toBe(true);
    expect(r2.state.players.p1.field.some((c) => c.instanceId === 'top-c')).toBe(true);
    expect(r2.state.pendingChoice?.kind).toBe('order_cards');

    // 残り2枚(top-a, top-b)をデッキの上に置く -> その後レインの登場時が発動してすべてLv3達成！
    const r3 = applyAction(r2.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: ['TOP', 'top-a', 'top-b'],
    });
    expect(r3.ok).toBe(true);
    expect(r3.state.pendingChoice).toBeNull();
    const lain = r3.state.players.p1.field.find((c) => c.instanceId === 'top-c');
    expect(lain?.powerModifier).toBe(4000);
    expect(r3.state.players.p1.hand.length).toBe(1); // レインの1ドロー
  });

  it('モーダル選択: リロードポイント(手札選択)と必中必殺(複数対象選択)がモーダル遷移して解決される', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD03',
      p2DeckId: 'SD01',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }, fixedRng()).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }, fixedRng()).state;

    // リロードポイント (NJ-SD03-016): costHandId未指定時は手札選択モーダルへ
    state.players.p1.stage = makeInstance('stg-reload', 'NJ-SD03-016', 'p1');
    const chosenHandId = state.players.p1.hand[2]!.instanceId;
    const s1 = applyAction(state, { type: 'ACTIVATE_STAGE', playerId: 'p1' });
    expect(s1.ok).toBe(true);
    expect(s1.state.pendingChoice?.kind).toBe('pick_from_hand');
    const s2 = applyAction(s1.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: [chosenHandId],
    });
    expect(s2.ok).toBe(true);
    expect(s2.state.pendingChoice).toBeNull();
    expect(s2.state.players.p1.stage?.underCards.map((c) => c.instanceId)).toEqual([chosenHandId]);
    expect(s2.state.players.p1.stageUsedThisTurn).toBe(true);

    // 必中必殺 (NJ-BP01-059): 複数選択モーダルで相手2体を選んでログへ
    const st = s2.state;
    st.players.p1.channel = getCardDef('NJ-BP01-031'); // #勝負師
    st.players.p2.field.push(
      makeInstance('opp-1', 'NJ-SD01-002', 'p2'),
      makeInstance('opp-2', 'NJ-SD01-003', 'p2'),
      makeInstance('opp-3', 'NJ-SD01-006', 'p2'),
      makeInstance('opp-4', 'NJ-SD01-007', 'p2'),
    );
    const costIds = ['cost-1', 'cost-2', 'cost-3', 'cost-4', 'cost-5', 'cost-6', 'cost-7'];
    st.players.p1.hand = [
      makeInstance('ev-hit', 'NJ-BP01-059', 'p1'),
      ...costIds.map((id) => makeInstance(id, 'NJ-SD03-002', 'p1')),
    ];
    const p1 = applyAction(st, {
      type: 'PLAY_CARD',
      playerId: 'p1',
      cardInstanceId: 'ev-hit',
      costCardIds: costIds,
    });
    expect(p1.ok).toBe(true);
    expect(p1.state.pendingChoice?.kind).toBe('pick_multiple');
    expect(p1.state.pendingChoice?.maxSelect).toBe(3);

    const p2 = applyAction(p1.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: ['opp-2', 'opp-4'],
    });
    expect(p2.ok).toBe(true);
    expect(p2.state.pendingChoice).toBeNull();
    expect(p2.state.players.p2.field.map((c) => c.instanceId)).toEqual(['opp-1', 'opp-3']);
  });

  it('NJ-BP01-021 (伏見ガク): 他#弾丸のバトル勝利時（手札の剣持を捨てて蘇生・防御側返り討ち含む）に発動する', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD01',
      p2DeckId: 'SD02',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }, fixedRng()).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }, fixedRng()).state;
    // P2の1ターン目アクションフェイズへ
    state = applyAction(state, { type: 'NEXT_PHASE', playerId: 'p1' }).state;
    state = applyAction(state, { type: 'SKIP_SET', playerId: 'p1' }).state;
    state = applyAction(state, { type: 'NEXT_PHASE', playerId: 'p2' }).state;

    // ケース1: 攻撃側の他#弾丸が勝利し、手札のLv4以下「剣持刀也」を捨ててそのまま蘇生
    const s1 = structuredClone(state);
    s1.players.p2.field.push(
      makeInstance('p2-mugi', 'NJ-BP01-004', 'p2'), // #弾丸 P6000
      makeInstance('p2-gaku', 'NJ-BP01-021', 'p2'), // 伏見ガク
    );
    s1.players.p2.hand = [makeInstance('p2-ken-hand', 'NJ-BP01-008', 'p2')]; // Lv4 剣持刀也
    const oppWeak = makeInstance('p1-weak', 'NJ-SD01-002', 'p1'); // P3000
    oppWeak.orientation = 'horizontal';
    s1.players.p1.field.push(oppWeak);

    const a1 = applyAction(s1, {
      type: 'ATTACK',
      playerId: 'p2',
      attackerId: 'p2-mugi',
      targetId: 'p1-weak',
    });
    expect(a1.ok).toBe(true);
    expect(a1.state.pendingChoice?.kind).toBe('pick_from_hand');

    const a2 = applyAction(a1.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p2',
      selectedIds: ['p2-ken-hand'],
    });
    expect(a2.ok).toBe(true);
    expect(a2.state.pendingChoice?.kind).toBe('pick_from_cards');

    const a3 = applyAction(a2.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p2',
      selectedIds: ['p2-ken-hand'],
    });
    expect(a3.ok).toBe(true);
    expect(a3.state.pendingChoice).toBeNull();
    expect(a3.state.players.p2.field.some((c) => c.instanceId === 'p2-ken-hand')).toBe(true);
    expect(a3.state.players.p2.log.some((c) => c.instanceId === 'p2-gaku')).toBe(true);

    // ケース2: 防御側（返り討ち）で他#弾丸がバトル勝利した場合も伏見ガクが発動
    const s2 = structuredClone(state);
    const p1Strong = makeInstance('p1-mugi', 'NJ-BP01-004', 'p1'); // #弾丸 P6000
    p1Strong.orientation = 'horizontal';
    s2.players.p1.field.push(p1Strong, makeInstance('p1-gaku', 'NJ-BP01-021', 'p1'));
    s2.players.p1.log.push(makeInstance('p1-ken-log', 'NJ-BP01-008', 'p1'));
    s2.players.p1.hand = [makeInstance('p1-cost', 'NJ-SD01-002', 'p1')];
    s2.players.p2.field.push(makeInstance('p2-weak', 'NJ-SD02-002', 'p2')); // P3000

    const d1 = applyAction(s2, {
      type: 'ATTACK',
      playerId: 'p2',
      attackerId: 'p2-weak',
      targetId: 'p1-mugi',
    });
    expect(d1.ok).toBe(true);
    expect(d1.state.pendingChoice?.playerId).toBe('p1');
    expect(d1.state.pendingChoice?.kind).toBe('pick_from_hand');
  });

  it('BP01追加カード: リゼCHセット入替・皇女の威光・Rainy Day・リゼSRカラーコール中止が正しく動作する', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD03',
      p2DeckId: 'SD01',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }, fixedRng()).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }, fixedRng()).state;

    // 1) リゼCH (NJ-BP01-062): セットエリアを手札に戻して手札から1枚セット
    state.players.p1.channel = getCardDef('NJ-BP01-062');
    state.players.p1.setArea = makeInstance('set-old', 'NJ-BP01-082', 'p1');
    state.players.p1.hand = [
      makeInstance('h-lize5', 'NJ-BP01-085', 'p1'),
      makeInstance('h-majesty', 'NJ-BP01-088', 'p1'),
      makeInstance('h-c1', 'NJ-BP01-082', 'p1'),
      makeInstance('h-c2', 'NJ-BP01-082', 'p1'),
    ];
    const ch1 = applyAction(state, { type: 'ACTIVATE_CHANNEL', playerId: 'p1' });
    expect(ch1.ok).toBe(true);
    expect(ch1.state.pendingChoice?.kind).toBe('pick_from_hand');
    const ch2 = applyAction(ch1.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: ['h-lize5'],
    });
    expect(ch2.ok).toBe(true);
    expect(ch2.state.players.p1.setArea?.instanceId).toBe('h-lize5');
    expect(ch2.state.players.p1.hand.some((c) => c.instanceId === 'set-old')).toBe(true);

    // 2) 皇女の威光 (NJ-BP01-088): セットのLv5 #カーニバル (リゼSR) を登場＋自カラー1枚表
    const m1 = applyAction(ch2.state, {
      type: 'PLAY_CARD',
      playerId: 'p1',
      cardInstanceId: 'h-majesty',
      costCardIds: ['h-c1', 'h-c2'],
    });
    expect(m1.ok).toBe(true);
    expect(m1.state.pendingChoice?.kind).toBe('confirm');
    const m2 = applyAction(m1.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: ['YES'],
    });
    expect(m2.ok).toBe(true);
    expect(m2.state.players.p1.field.some((c) => c.instanceId === 'h-lize5')).toBe(true);
    expect(m2.state.players.p1.colorLine.filter((c) => c.faceUp).length).toBe(1);

    // 3) Rainy Day (NJ-BP01-090): 3枚目下置きでデッキ下へ＋ログからLv4リゼ登場
    const st3 = m2.state;
    const rainy = makeInstance('stg-rainy', 'NJ-BP01-090', 'p1');
    rainy.underCards = [
      makeInstance('u1', 'NJ-BP01-082', 'p1'),
      makeInstance('u2', 'NJ-BP01-082', 'p1'),
    ];
    st3.players.p1.stage = rainy;
    st3.players.p1.log.push(makeInstance('log-lize4', 'NJ-BP01-125', 'p1'));
    const r1 = applyAction(st3, { type: 'ACTIVATE_STAGE', playerId: 'p1' });
    expect(r1.ok).toBe(true);
    expect(r1.state.pendingChoice?.kind).toBe('order_cards');
    const orderIds = r1.state.pendingChoice!.cards.map((c) => c.instanceId);
    const r2 = applyAction(r1.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: orderIds,
    });
    expect(r2.ok).toBe(true);
    expect(r2.state.players.p1.stage).toBeNull();
    // ログにはコストのリゼLv0とlog-lize4が複数あるため選択モーダルが出る
    expect(r2.state.pendingChoice?.kind).toBe('pick_from_cards');
    const r3 = applyAction(r2.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: ['log-lize4'],
    });
    expect(r3.ok).toBe(true);
    expect(r3.state.players.p1.field.some((c) => c.instanceId === 'log-lize4')).toBe(true);

    // 4) リゼSR (NJ-BP01-085): ヨコの時に相手カラーコールを裏カラー公開で中止
    const st4 = r3.state;
    st4.activePlayer = 'p2';
    st4.phase = 'action';
    const lizeSr = st4.players.p1.field.find((c) => c.instanceId === 'h-lize5')!;
    lizeSr.orientation = 'horizontal';
    st4.players.p2.field = [makeInstance('p2-caller', 'NJ-SD01-003', 'p2')];
    const targetCc = st4.players.p1.colorLine.find((c) => !c.faceUp)!;
    const cc1 = applyAction(st4, {
      type: 'COLOR_CALL',
      playerId: 'p2',
      callerId: 'p2-caller',
      targetColorCardId: targetCc.id,
    });
    expect(cc1.ok).toBe(true);
    expect(cc1.state.pendingBlock?.kind).toBe('color_call');
    const cc2 = applyAction(cc1.state, {
      type: 'RESPOND_BLOCK',
      playerId: 'p1',
      blockerInstanceId: null,
      cancelWithCardId: 'h-lize5',
    });
    expect(cc2.ok).toBe(true);
    expect(cc2.state.pendingBlock).toBeNull();
    expect(cc2.state.players.p2.nijiArea.length).toBe(0);
    expect(cc2.state.players.p1.colorLine.filter((c) => c.faceUp).length).toBe(2);
  });

  it('BP01追加カード: 社築Lv2(手札+ログ+デッキ上)と葛葉SR(ログ20枚SPコール)が動作する', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD02',
      p2DeckId: 'SD01',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }, fixedRng()).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }, fixedRng()).state;

    // 社築 Lv2 (NJ-BP01-049)
    state.players.p1.hand = [
      makeInstance('yashiro', 'NJ-BP01-049', 'p1'),
      makeInstance('yc1', 'NJ-SD02-002', 'p1'),
      makeInstance('yc2', 'NJ-SD02-002', 'p1'),
    ];
    state.players.p1.deck.push(
      makeInstance('d-top3', 'NJ-SD02-003', 'p1'),
      makeInstance('d-top2', 'NJ-SD02-004', 'p1'),
      makeInstance('d-top1', 'NJ-SD02-005', 'p1'),
    );
    const y1 = applyAction(state, {
      type: 'PLAY_CARD',
      playerId: 'p1',
      cardInstanceId: 'yashiro',
      costCardIds: ['yc1', 'yc2'],
    });
    expect(y1.ok).toBe(true);
    expect(y1.state.pendingChoice?.cards.map((c) => c.instanceId)).toEqual([
      'd-top1',
      'd-top2',
      'd-top3',
    ]);
    const y2 = applyAction(y1.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: ['d-top1'],
    });
    expect(y2.ok).toBe(true);
    expect(y2.state.players.p1.hand.some((c) => c.instanceId === 'd-top1')).toBe(true);
    const y3 = applyAction(y2.state, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: ['d-top2'],
    });
    expect(y3.ok).toBe(true);
    expect(y3.state.players.p1.log.some((c) => c.instanceId === 'd-top2')).toBe(true);
    expect(y3.state.players.p1.deck[y3.state.players.p1.deck.length - 1]?.instanceId).toBe(
      'd-top3',
    );

    // 葛葉 SR (NJ-BP01-040): ログ20枚以上で裏カラーへSPコール
    const st2 = y3.state;
    for (let i = 0; i < 20; i++) {
      st2.players.p1.log.push(makeInstance(`fill-${i}`, 'NJ-SD02-002', 'p1'));
    }
    st2.players.p2.colorLine[0]!.color = 'red'; // 葛葉SRは R,I,V 持ち
    st2.players.p2.colorLine[0]!.faceUp = false;
    st2.players.p1.hand = [
      makeInstance('kuzuha-sr', 'NJ-BP01-040', 'p1'),
      makeInstance('kc1', 'NJ-SD02-002', 'p1'),
      makeInstance('kc2', 'NJ-SD02-002', 'p1'),
      makeInstance('kc3', 'NJ-SD02-002', 'p1'),
    ];
    const k1 = applyAction(st2, {
      type: 'PLAY_CARD',
      playerId: 'p1',
      cardInstanceId: 'kuzuha-sr',
      costCardIds: ['kc1', 'kc2', 'kc3'],
    });
    expect(k1.ok).toBe(true);
    expect(k1.state.players.p1.nijiArea.some((c) => c.color === 'red')).toBe(true);
  });

  it('NJ-BP01-045 (早瀬走) triggers only the cost+same-tag engine effect without duplicate declarative trigger', () => {
    let state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD01',
      p2DeckId: 'SD02',
      firstPlayer: 'p1',
      rng: fixedRng(),
    });
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p1', redraw: false }).state;
    state = applyAction(state, { type: 'MULLIGAN', playerId: 'p2', redraw: false }).state;
    state.phase = 'action';
    state.activePlayer = 'p1';

    // p1 field: 早瀬走 (vertical, #フラワー #B級), シェリン (horizontal, #フラワー), 笹木 (horizontal, 別タグ)
    const hayase = makeInstance('hayase-45', 'NJ-BP01-045', 'p1');
    hayase.orientation = 'vertical';
    const matchingAlly = makeInstance('shellin', 'NJ-BP01-010', 'p1');
    matchingAlly.orientation = 'horizontal';
    const unrelatedAlly = makeInstance('other', 'NJ-SD03-002', 'p1');
    unrelatedAlly.orientation = 'horizontal';
    state.players.p1.field = [hayase, matchingAlly, unrelatedAlly];
    // 対象カラーカードを裏向きではなく表向き赤（早瀬走のRに一致）にしてトリガー割り込みを回避
    state.players.p2.colorLine[0]!.color = 'red';
    state.players.p2.colorLine[0]!.faceUp = true;

    const cc = applyAction(state, {
      type: 'COLOR_CALL',
      playerId: 'p1',
      callerId: 'hayase-45',
      targetColorCardId: state.players.p2.colorLine[0]!.id,
    });
    expect(cc.ok).toBe(true);
    const resolvedState = cc.state.pendingBlock
      ? applyAction(cc.state, {
          type: 'RESPOND_BLOCK',
          playerId: 'p2',
          blockerInstanceId: null,
        }).state
      : cc.state;
    // 宣言的効果ではなく「ログに置いて味方をタテにするか」の confirm だけが出る
    expect(resolvedState.pendingChoice?.kind).toBe('confirm');
    expect(resolvedState.pendingChoice?.title).toContain('早瀬走');

    // 効果発動を承認 -> 早瀬走はログへ移動し、同じ#のシェリンだけがタテになる
    const confirmed = applyAction(resolvedState, {
      type: 'RESOLVE_CHOICE',
      playerId: 'p1',
      selectedIds: ['YES'],
    });
    expect(confirmed.ok).toBe(true);
    expect(confirmed.state.pendingChoice).toBeNull();
    expect(confirmed.state.players.p1.log.some((c) => c.instanceId === 'hayase-45')).toBe(true);
    expect(confirmed.state.players.p1.field.find((c) => c.instanceId === 'shellin')?.orientation).toBe('vertical');
    expect(confirmed.state.players.p1.field.find((c) => c.instanceId === 'other')?.orientation).toBe('horizontal');

    // 同じ#を持つヨコ向きライバーがいないときは confirm も出ない（別タグや自分自身は対象外）
    const hayase2 = makeInstance('hayase-45b', 'NJ-BP01-045', 'p1');
    hayase2.orientation = 'vertical';
    const unrelated2 = makeInstance('other2', 'NJ-SD03-002', 'p1');
    unrelated2.orientation = 'horizontal';
    state.players.p1.field = [hayase2, unrelated2];
    const cc2 = applyAction(state, {
      type: 'COLOR_CALL',
      playerId: 'p1',
      callerId: 'hayase-45b',
      targetColorCardId: state.players.p2.colorLine[0]!.id,
    });
    expect(cc2.ok).toBe(true);
    expect(cc2.state.pendingChoice).toBeNull();
    expect(cc2.state.players.p1.field.find((c) => c.instanceId === 'hayase-45b')?.orientation).toBe('horizontal');
    expect(cc2.state.players.p1.field.find((c) => c.instanceId === 'other2')?.orientation).toBe('horizontal');
  });
});

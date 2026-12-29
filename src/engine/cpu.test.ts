import { describe, expect, it } from 'vitest';
import {
  decideCpuAction,
  getFallbackCpuAction,
  isCpuTurn,
  MAX_CPU_ACTIONS_PER_TURN,
  resolveCpuPersonality,
  type CpuPersonality,
} from './cpu.ts';
import { CHANNEL_AI_STRATEGIES } from './cpuChannelStrategies.ts';
import { applyAction, createGameState, getVisibleState } from './gameEngine.ts';
import { CARD_DATABASE, getCardDef } from './starterCards.ts';
import type { CardInstance, GameState, PlayerId } from './types.ts';

function makeSeededRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 0x100000000;
  };
}

function makeInstance(instanceId: string, cardId: string, owner: PlayerId): CardInstance {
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

function simulateCpuVsCpu(
  p1DeckId: string,
  p2DeckId: string,
  p1Personality: CpuPersonality,
  p2Personality: CpuPersonality,
  seed: number,
): { state: GameState; steps: number; fallbackCount: number } {
  const rng = makeSeededRng(seed);
  let state = createGameState({
    p1Name: 'CPU 1',
    p2Name: 'CPU 2',
    p1DeckId,
    p2DeckId,
    firstPlayer: 'p1',
    rng,
  });

  let steps = 0;
  let fallbackCount = 0;
  let turnActions = 0;
  let lastTurn = state.turn;
  let lastActive = state.activePlayer;

  while (state.phase !== 'gameover' && steps < 1500) {
    if (state.turn !== lastTurn || state.activePlayer !== lastActive) {
      turnActions = 0;
      lastTurn = state.turn;
      lastActive = state.activePlayer;
    }

    const actor: PlayerId = isCpuTurn(state, 'p1') ? 'p1' : 'p2';
    const personality = actor === 'p1' ? p1Personality : p2Personality;
    const visible = getVisibleState(state, actor);

    const action =
      turnActions >= MAX_CPU_ACTIONS_PER_TURN
        ? getFallbackCpuAction(visible)
        : decideCpuAction(visible, personality);

    if (!action) break;

    let res = applyAction(state, action, rng);
    if (!res.ok) {
      fallbackCount++;
      const fb = getFallbackCpuAction(visible);
      expect(fb, `fallback should exist after error: ${res.error}`).not.toBeNull();
      res = applyAction(state, fb!, rng);
      expect(res.ok, `fallback failed: ${res.error}`).toBe(true);
    }

    state = res.state;
    steps++;
    turnActions++;
  }

  return { state, steps, fallbackCount };
}

describe('CPU decision engine', () => {
  it('takes guaranteed 7th-color lethal via face-up COLOR_CALL', () => {
    const rng = makeSeededRng(42);
    const state = createGameState({
      p1Name: 'P1',
      p2Name: 'CPU',
      p1DeckId: 'SD01',
      p2DeckId: 'SD02',
      firstPlayer: 'p1',
      rng,
    });
    state.phase = 'action';
    state.turn = 4;
    state.activePlayer = 'p2';
    state.players.p1.mulliganDone = true;
    state.players.p2.mulliganDone = true;

    // CPUは6色獲得済み。相手の表向きカラーカードが 'red'
    state.players.p2.nijiArea = [
      { id: 'c1', color: 'orange', faceUp: true },
      { id: 'c2', color: 'yellow', faceUp: true },
      { id: 'c3', color: 'green', faceUp: true },
      { id: 'c4', color: 'blue', faceUp: true },
      { id: 'c5', color: 'indigo', faceUp: true },
      { id: 'c6', color: 'purple', faceUp: true },
    ];
    state.players.p1.colorLine = [
      { id: 'p1-color-red', color: 'red', faceUp: true },
    ];
    state.players.p1.field = [];

    // 赤を持つライバーをCPUの場に置く
    const redLiver = makeInstance('p2-red', 'NJ-SD01-002', 'p2');
    const def = getCardDef(redLiver.cardId);
    // 念のため全色扱いを付与して確実に赤一致にする
    if (!def.colors.includes('red')) {
      redLiver.allColorsThisTurn = true;
    }
    state.players.p2.field = [redLiver];

    const visible = getVisibleState(state, 'p2');
    const action = decideCpuAction(visible, 'control');
    expect(action).toEqual({
      type: 'COLOR_CALL',
      playerId: 'p2',
      callerId: 'p2-red',
      targetColorCardId: 'p1-color-red',
    });
  });

  it('blocks a guaranteed lethal COLOR_CALL even with a weaker blocker', () => {
    const rng = makeSeededRng(7);
    const state = createGameState({
      p1Name: 'P1',
      p2Name: 'CPU',
      p1DeckId: 'SD01',
      p2DeckId: 'SD02',
      firstPlayer: 'p1',
      rng,
    });
    state.phase = 'action';
    state.turn = 5;
    state.activePlayer = 'p1';
    state.players.p1.mulliganDone = true;
    state.players.p2.mulliganDone = true;

    state.players.p1.nijiArea = [
      { id: 'c1', color: 'orange', faceUp: true },
      { id: 'c2', color: 'yellow', faceUp: true },
      { id: 'c3', color: 'green', faceUp: true },
      { id: 'c4', color: 'blue', faceUp: true },
      { id: 'c5', color: 'indigo', faceUp: true },
      { id: 'c6', color: 'purple', faceUp: true },
    ];
    state.players.p2.colorLine = [
      { id: 'p2-color-red', color: 'red', faceUp: true },
    ];

    const attacker = makeInstance('p1-atk', 'NJ-SD01-002', 'p1');
    attacker.allColorsThisTurn = true;
    attacker.powerModifier = 5000;
    state.players.p1.field = [attacker];

    const blockerDef = Object.values(CARD_DATABASE).find(
      (c) => c.type === 'liver' && c.hasBlocker,
    );
    expect(blockerDef).toBeDefined();
    const blocker = makeInstance('p2-blk', blockerDef!.id, 'p2');
    state.players.p2.field = [blocker];
    state.pendingBlock = {
      kind: 'color_call',
      attackerPlayerId: 'p1',
      attackerInstanceId: 'p1-atk',
      targetColorCardId: 'p2-color-red',
      defenderPlayerId: 'p2',
    };

    const visible = getVisibleState(state, 'p2');
    const action = decideCpuAction(visible, 'aggro');
    expect(action).toEqual({
      type: 'RESPOND_BLOCK',
      playerId: 'p2',
      blockerInstanceId: 'p2-blk',
    });
  });

  it('prefers paying costs from hand rather than sacrificing field livers, and deploys with full hand', () => {
    const rng = makeSeededRng(123);
    const state = createGameState({
      p1Name: 'P1',
      p2Name: 'CPU',
      p1DeckId: 'SD01',
      p2DeckId: 'SD02',
      firstPlayer: 'p1',
      rng,
    });
    state.phase = 'main';
    state.turn = 2;
    state.activePlayer = 'p2';
    state.players.p1.mulliganDone = true;
    state.players.p2.mulliganDone = true;
    state.players.p2.channelUsedThisTurn = true;

    // 場にライバーを1体配置（ヨコ向きでも盤面枠が空いているので温存すべき）
    const fieldLiver = makeInstance('p2-field-1', 'NJ-SD02-002', 'p2');
    fieldLiver.orientation = 'horizontal';
    state.players.p2.field = [fieldLiver];

    // 手札を6枚用意（Lv1〜Lv2のライバーを含む）
    state.players.p2.hand = [
      makeInstance('p2-h1', 'NJ-SD02-002', 'p2'),
      makeInstance('p2-h2', 'NJ-SD02-003', 'p2'),
      makeInstance('p2-h3', 'NJ-SD02-004', 'p2'),
      makeInstance('p2-h4', 'NJ-SD02-005', 'p2'),
      makeInstance('p2-h5', 'NJ-SD02-007', 'p2'),
      makeInstance('p2-h6', 'NJ-SD02-008', 'p2'),
    ];

    const visible = getVisibleState(state, 'p2');
    for (const personality of ['aggro', 'control'] as const) {
      const action = decideCpuAction(visible, personality);
      expect(action.type).toBe('PLAY_CARD');
      if (action.type === 'PLAY_CARD') {
        expect(action.costCardIds).not.toContain('p2-field-1');
      }
    }
  });

  it('does not sacrifice a lethal liver in main phase and goes straight to action phase for lethal', () => {
    const rng = makeSeededRng(77);
    const state = createGameState({
      p1Name: 'P1',
      p2Name: 'CPU',
      p1DeckId: 'SD01',
      p2DeckId: 'SD02',
      firstPlayer: 'p1',
      rng,
    });
    state.phase = 'main';
    state.turn = 4;
    state.activePlayer = 'p2';
    state.players.p1.mulliganDone = true;
    state.players.p2.mulliganDone = true;

    // CPUは6色獲得済み、相手の表向きカラーは赤、相手ブロッカーなし
    state.players.p2.nijiArea = [
      { id: 'c1', color: 'orange', faceUp: true },
      { id: 'c2', color: 'yellow', faceUp: true },
      { id: 'c3', color: 'green', faceUp: true },
      { id: 'c4', color: 'blue', faceUp: true },
      { id: 'c5', color: 'indigo', faceUp: true },
      { id: 'c6', color: 'purple', faceUp: true },
    ];
    state.players.p1.colorLine = [
      { id: 'p1-color-red', color: 'red', faceUp: true },
    ];
    state.players.p1.field = [];

    // リーサル可能なライバーが場に1体だけいて、手札はLv2ライバー1枚のみ（場のライバーをコストにすれば出せる状態）
    const lethalLiver = makeInstance('p2-lethal', 'NJ-SD02-002', 'p2');
    lethalLiver.allColorsThisTurn = true;
    state.players.p2.field = [lethalLiver];
    state.players.p2.hand = [makeInstance('p2-h-lv2', 'NJ-SD02-007', 'p2')];

    const visible = getVisibleState(state, 'p2');
    const mainAction = decideCpuAction(visible, 'aggro');
    expect(mainAction).toEqual({ type: 'NEXT_PHASE', playerId: 'p2' });
  });

  it('uses SET AREA when hand has 1-4 cards to maximize next-turn 5-card refill draw', () => {
    const rng = makeSeededRng(55);
    const state = createGameState({
      p1Name: 'P1',
      p2Name: 'CPU',
      p1DeckId: 'SD01',
      p2DeckId: 'SD02',
      firstPlayer: 'p1',
      rng,
    });
    state.phase = 'set';
    state.turn = 2;
    state.activePlayer = 'p2';
    state.players.p1.mulliganDone = true;
    state.players.p2.mulliganDone = true;
    state.players.p2.setArea = null;
    // 手札1枚だけでもセットすれば次ターン5枚ドロー＋セット1枚で+1アド
    state.players.p2.hand = [makeInstance('p2-only', 'NJ-SD02-007', 'p2')];

    const visible = getVisibleState(state, 'p2');
    const action = decideCpuAction(visible, 'aggro');
    expect(action).toEqual({
      type: 'SET_CARD',
      playerId: 'p2',
      cardInstanceId: 'p2-only',
    });
  });

  it('applies Ishigami channel strategy (mulligan keep Lv2 swap, active swap YES, prioritize Meruto SR)', () => {
    const rng = makeSeededRng(88);
    const state = createGameState({
      p1Name: 'P1',
      p2Name: 'CPU',
      p1DeckId: 'SD01',
      p2DeckId: 'SD04',
      firstPlayer: 'p1',
      rng,
    });
    state.players.p2.channel = getCardDef('NJ-BP01-091');
    state.players.p2.mulliganDone = false;
    state.phase = 'mulligan';
    // Lv0〜1は無くても進化持ちLv2石神があればキープ
    state.players.p2.hand = [
      makeInstance('p2-h1', 'NJ-BP01-097', 'p2'),
      makeInstance('p2-h2', 'NJ-BP01-104', 'p2'),
      makeInstance('p2-h3', 'NJ-BP01-108', 'p2'),
      makeInstance('p2-h4', 'NJ-BP01-099', 'p2'),
      makeInstance('p2-h5', 'NJ-BP01-104', 'p2'),
    ];
    const mulAction = decideCpuAction(getVisibleState(state, 'p2'), 'aggro');
    expect(mulAction).toEqual({ type: 'MULLIGAN', playerId: 'p2', redraw: false });

    // tokui_lv2_swap の confirm は積極的に YES
    state.phase = 'action';
    state.players.p1.mulliganDone = true;
    state.players.p2.mulliganDone = true;
    state.pendingChoice = {
      id: 'ch-swap',
      playerId: 'p2',
      title: 'swap',
      description: 'swap',
      kind: 'confirm',
      cards: [makeInstance('p2-lv2', 'NJ-BP01-097', 'p2')],
      canSkip: true,
      continuation: {
        type: 'confirm_optional',
        label: '石神のぞみ',
        effectKind: 'tokui_lv2_swap',
        sourceInstanceId: 'p2-lv2',
      },
    };
    const confirmAction = decideCpuAction(getVisibleState(state, 'p2'), 'aggro');
    expect(confirmAction).toEqual({
      type: 'RESOLVE_CHOICE',
      playerId: 'p2',
      selectedIds: ['YES'],
    });

    // top3 進化先では倉持めるとSR (NJ-BP01-104) を最優先で選ぶ
    state.pendingChoice = {
      id: 'ch-top3',
      playerId: 'p2',
      title: 'pick',
      description: 'pick',
      kind: 'pick_from_cards',
      cards: [
        makeInstance('t1', 'NJ-BP01-101', 'p2'),
        makeInstance('t2', 'NJ-BP01-104', 'p2'),
        makeInstance('t3', 'NJ-BP01-108', 'p2'),
      ],
      eligibleIds: ['t1', 't2', 't3'],
      canSkip: true,
      continuation: {
        type: 'optional_zone_pick',
        label: '石神のぞみ',
        sourceZone: 'top3',
        actionKind: 'summon_horizontal',
        returnRemainingTo: 'bottom',
      },
    };
    const pickAction = decideCpuAction(getVisibleState(state, 'p2'), 'aggro');
    expect(pickAction).toEqual({
      type: 'RESOLVE_CHOICE',
      playerId: 'p2',
      selectedIds: ['t2'],
    });
  });

  it('applies Ibrahim channel strategy (activates channel for free stage instead of paying Lv3)', () => {
    const rng = makeSeededRng(99);
    const state = createGameState({
      p1Name: 'P1',
      p2Name: 'CPU',
      p1DeckId: 'SD01',
      p2DeckId: 'SD02',
      firstPlayer: 'p1',
      rng,
    });
    state.phase = 'main';
    state.turn = 2;
    state.activePlayer = 'p2';
    state.players.p1.mulliganDone = true;
    state.players.p2.mulliganDone = true;
    state.players.p2.channel = getCardDef('NJ-BP01-031');
    state.players.p2.stage = null;
    state.players.p2.hand = [
      makeInstance('p2-stg', 'NJ-BP01-060', 'p2'),
      makeInstance('p2-c1', 'NJ-BP01-038', 'p2'),
      makeInstance('p2-c2', 'NJ-BP01-038', 'p2'),
      makeInstance('p2-c3', 'NJ-BP01-038', 'p2'),
    ];

    const action = decideCpuAction(getVisibleState(state, 'p2'), 'aggro');
    expect(action).toEqual({
      type: 'ACTIVATE_CHANNEL',
      playerId: 'p2',
      targetInstanceId: undefined,
    });
  });

  it('registers AI strategy for every channel card in CARD_DATABASE', () => {
    const allChannels = Object.values(CARD_DATABASE).filter(
      (c) => c.type === 'channel',
    );
    expect(allChannels.length).toBe(14);
    for (const ch of allChannels) {
      expect(CHANNEL_AI_STRATEGIES[ch.id]).toBeDefined();
    }
  });

  it('auto-resolves CPU personality from channel and deck composition', () => {
    // アグロ型（コール重視）
    expect(resolveCpuPersonality('auto', 'NJ-BP01-061')).toBe('aggro'); // 皇れお
    expect(resolveCpuPersonality('auto', 'NJ-BP01-091')).toBe('aggro'); // 石神のぞみ
    expect(resolveCpuPersonality('auto', 'NJ-SD04-001')).toBe('aggro'); // 加賀美ハヤト
    // ミッドレンジ型（バトル制圧重視）
    expect(resolveCpuPersonality('auto', 'NJ-SD01-001')).toBe('midrange'); // 月ノ美兎
    expect(resolveCpuPersonality('auto', 'NJ-BP01-001')).toBe('midrange'); // 剣持刀也
    expect(resolveCpuPersonality('auto', 'NJ-BP01-031')).toBe('midrange'); // イブラヒム
    // コントロール型（リソース・防御重視）
    expect(resolveCpuPersonality('auto', 'NJ-SD02-001')).toBe('control'); // 葛葉
    expect(resolveCpuPersonality('auto', 'NJ-BP01-002')).toBe('control'); // でびる
    expect(resolveCpuPersonality('auto', 'NJ-BP01-032')).toBe('control'); // 椎名唯華
    expect(resolveCpuPersonality('auto', 'NJ-SD03-001')).toBe('control'); // 笹木咲
    // 手動指定は維持
    expect(resolveCpuPersonality('control', 'NJ-BP01-091')).toBe('control');
    expect(resolveCpuPersonality('midrange', 'NJ-SD02-001')).toBe('midrange');
  });

  it('prefers winning battle over blind face-down color call in midrange personality', () => {
    const rng = makeSeededRng(777);
    const state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD02',
      p2DeckId: 'SD01',
      firstPlayer: 'p1',
      rng,
    });
    state.phase = 'action';
    state.turn = 4;
    state.activePlayer = 'p2';
    state.players.p1.mulliganDone = true;
    state.players.p2.mulliganDone = true;
    // 相手カラーはすべて裏向き
    for (const cc of state.players.p1.colorLine) {
      cc.faceUp = false;
    }
    // P2にタテ向き高パワーライバー、P1にヨコ向き低パワーライバー
    state.players.p2.field = [makeInstance('p2-atk', 'NJ-SD01-009', 'p2')];
    const oppTarget = makeInstance('p1-rest', 'NJ-SD02-002', 'p1');
    oppTarget.orientation = 'horizontal';
    state.players.p1.field = [oppTarget];

    const action = decideCpuAction(getVisibleState(state, 'p2'), 'midrange');
    expect(action.type).toBe('ATTACK');
  });

  it('aggro prefers guaranteed face-up call over blind 3-color face-down call, and favorable battle over blind call', () => {
    const rng = makeSeededRng(778);
    const state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD02',
      p2DeckId: 'SD04',
      firstPlayer: 'p1',
      rng,
    });
    state.phase = 'action';
    state.turn = 4;
    state.activePlayer = 'p2';
    state.players.p1.mulliganDone = true;
    state.players.p2.mulliganDone = true;

    // 1) 表向き一致ライバー vs 3色裏向きコール：確定表向きコールを優先すること
    const threeColorDef = Object.values(CARD_DATABASE).find(
      (c) => c.type === 'liver' && c.colors.length >= 3,
    );
    expect(threeColorDef).toBeDefined();
    const targetColor = threeColorDef!.colors[0]!;
    state.players.p1.colorLine = [
      { id: 'c-up', color: targetColor, faceUp: true },
      { id: 'c-down', color: 'purple', faceUp: false },
    ];
    state.players.p1.field = [];
    state.players.p2.field = [makeInstance('p2-3c', threeColorDef!.id, 'p2')];

    const callAction = decideCpuAction(getVisibleState(state, 'p2'), 'aggro');
    expect(callAction).toEqual({
      type: 'COLOR_CALL',
      playerId: 'p2',
      callerId: 'p2-3c',
      targetColorCardId: 'c-up',
    });

    // 2) 裏向きカラーのみ＋相手にヨコ向きライバーがいる盤面：アグロでも一方勝ちバトルを優先すること
    for (const cc of state.players.p1.colorLine) {
      cc.faceUp = false;
    }
    const oppRested = makeInstance('p1-rest', 'NJ-SD02-002', 'p1');
    oppRested.orientation = 'horizontal';
    state.players.p1.field = [oppRested];
    const strongAggro = makeInstance('p2-strong', threeColorDef!.id, 'p2');
    strongAggro.powerModifier = 5000;
    state.players.p2.field = [strongAggro];

    const battleAction = decideCpuAction(getVisibleState(state, 'p2'), 'aggro');
    expect(battleAction.type).toBe('ATTACK');
  });

  it('assigns non-matching liver to battle so guaranteed face-up caller is preserved', () => {
    const rng = makeSeededRng(779);
    const state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD02',
      p2DeckId: 'SD01',
      firstPlayer: 'p1',
      rng,
    });
    state.phase = 'action';
    state.turn = 4;
    state.activePlayer = 'p2';
    state.players.p1.mulliganDone = true;
    state.players.p2.mulliganDone = true;

    const redDef = Object.values(CARD_DATABASE).find(
      (c) => c.type === 'liver' && c.colors.includes('red') && (c.power ?? 0) >= 4000,
    );
    const nonRedDef = Object.values(CARD_DATABASE).find(
      (c) => c.type === 'liver' && !c.colors.includes('red') && (c.power ?? 0) >= 4000,
    );
    expect(redDef).toBeDefined();
    expect(nonRedDef).toBeDefined();

    state.players.p1.colorLine = [{ id: 'c-red', color: 'red', faceUp: true }];
    const oppRested = makeInstance('p1-weak', 'NJ-SD02-002', 'p1');
    oppRested.orientation = 'horizontal';
    state.players.p1.field = [oppRested];

    // 配列先頭に赤一致ライバー、2番目に赤不一致ライバーを置く
    state.players.p2.field = [
      makeInstance('p2-caller', redDef!.id, 'p2'),
      makeInstance('p2-attacker', nonRedDef!.id, 'p2'),
    ];

    const action = decideCpuAction(getVisibleState(state, 'p2'), 'midrange');
    // バトルに回るのは赤不一致の p2-attacker であるべき（p2-caller を潰さない）
    expect(action).toEqual({
      type: 'ATTACK',
      playerId: 'p2',
      attackerId: 'p2-attacker',
      targetId: 'p1-weak',
    });
  });

  it('does not sacrifice a ready Lv3 liver on field to play a lower-level Lv2 liver when field is not full', () => {
    const rng = makeSeededRng(888);
    const state = createGameState({
      p1Name: 'P1',
      p2Name: 'P2',
      p1DeckId: 'SD01',
      p2DeckId: 'SD04',
      firstPlayer: 'p1',
      rng,
    });
    state.phase = 'main';
    state.turn = 2;
    state.activePlayer = 'p2';
    state.players.p1.mulliganDone = true;
    state.players.p2.mulliganDone = true;
    state.players.p2.channel = getCardDef('NJ-BP01-091'); // 石神のぞみチャンネル
    state.players.p2.stage = null;
    // 場にタテ向きLv3獅子堂あかり、手札にLv2石神のぞみ＋手札1枚
    const akariLv3 = makeInstance('p2-akari3', 'NJ-BP01-108', 'p2');
    akariLv3.orientation = 'vertical';
    state.players.p2.field = [akariLv3];
    state.players.p2.hand = [
      makeInstance('p2-ishigami2', 'NJ-BP01-097', 'p2'),
      makeInstance('p2-extra', 'NJ-BP01-098', 'p2'),
    ];

    const action = decideCpuAction(getVisibleState(state, 'p2'), 'aggro');
    expect(action.type).toBe('NEXT_PHASE');
  });

  it('completes full CPU vs CPU matches across starter decks without stalling', () => {
    const matchups: [string, string, CpuPersonality, CpuPersonality, number][] = [
      ['SD01', 'SD02', 'midrange', 'control', 101],
      ['SD03', 'SD04', 'control', 'aggro', 202],
      ['SD01', 'SD04', 'midrange', 'aggro', 303],
      ['SD02', 'SD03', 'control', 'control', 404],
    ];

    for (const [d1, d2, p1, p2, seed] of matchups) {
      const result = simulateCpuVsCpu(d1, d2, p1, p2, seed);
      expect(result.state.phase).toBe('gameover');
      expect(result.state.winner).not.toBeNull();
      expect(result.steps).toBeLessThan(1500);
      expect(result.fallbackCount).toBeLessThan(20);
    }
  });
});

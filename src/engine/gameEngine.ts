import { validateDeck, type CustomDeckData } from './deckBuilder.ts';
import {
  getCardEffect,
  getFieldCardCostValue,
  type EffectContext,
} from './effects/index.ts';
import {
  executeCancelDefenseOption,
  getCancelDefenseOptions,
  getDeclarativeDeckLevel,
  resolveDeclarativePick,
} from './effects/declarativeEngine.ts';
import { getCardDef, getStarterDeck } from './starterCards.ts';
import {
  COLOR_LABELS,
  SEVEN_COLORS,
  type CardDefinition,
  type CardInstance,
  type ColorCard,
  type GameAction,
  type GameLogEntry,
  type GameState,
  type PendingChoice,
  type PlayerId,
  type PlayerState,
  type VisibleGameState,
  type VisiblePlayerState,
} from './types.ts';

export type Rng = () => number;

export function opponentOf(playerId: PlayerId): PlayerId {
  return playerId === 'p1' ? 'p2' : 'p1';
}

export function shuffle<T>(items: T[], rng: Rng = Math.random): T[] {
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = arr[i]!;
    arr[i] = arr[j]!;
    arr[j] = tmp;
  }
  return arr;
}

function hasSharedTag(a: CardDefinition, b: CardDefinition): boolean {
  return a.tags.some((t) => b.tags.includes(t));
}

function getDeckLevel(card: CardInstance): number {
  const def = getCardDef(card.cardId);
  const override = getDeclarativeDeckLevel(def);
  if (override !== undefined) return override;
  // 舞元啓介 (NJ-BP01-048): デッキのこのカードはLv3として扱う
  if (def.id === 'NJ-BP01-048') return 3;
  return def.level;
}

function checkLimitedCondition(
  def: CardDefinition,
  channel: CardDefinition,
): string | null {
  const txt = def.text;
  if (txt.includes('限定:同じ#')) {
    if (!hasSharedTag(def, channel)) {
      return `【限定:同じ#】チャンネル (${channel.name}) と共通の#タグがないためプレイできません。`;
    }
  }
  const tagMatch = txt.match(/限定:(#[^\s\n】]+)/);
  if (tagMatch?.[1]) {
    const reqTag = tagMatch[1];
    if (!channel.tags.includes(reqTag)) {
      return `【限定:${reqTag}】チャンネルが ${reqTag} を持たないためプレイできません。`;
    }
  }
  const nameMatch = txt.match(/限定:「([^」]+)」/);
  if (nameMatch?.[1]) {
    const reqName = nameMatch[1];
    if (channel.name !== reqName) {
      return `【限定:「${reqName}」】チャンネルが「${reqName}」ではないためプレイできません。`;
    }
  }
  return null;
}

function resetInstanceForLog(card: CardInstance): void {
  card.orientation = 'vertical';
  card.powerModifier = 0;
  card.cantStandNextTurn = false;
  card.cantColorCallThisTurn = false;
  card.cantAttackThisTurn = false;
  card.cantBlockThisTurn = false;
  card.allColorsThisTurn = false;
  card.underCards = [];
}

function buildDeckInstances(
  owner: PlayerId,
  deckId: string,
  rng: Rng,
  customDeck?: CustomDeckData,
): CardInstance[] {
  const cardList =
    customDeck && validateDeck(customDeck).valid
      ? customDeck.cards
      : getStarterDeck(deckId).cards;
  const instances: CardInstance[] = [];
  let seq = 1;
  for (const entry of cardList) {
    const artId =
      'artId' in entry && typeof entry.artId === 'string'
        ? entry.artId
        : undefined;
    for (let i = 0; i < entry.count; i++) {
      instances.push({
        instanceId: `${owner}-c${seq++}`,
        cardId: entry.cardId,
        ...(artId && artId !== entry.cardId ? { artId } : {}),
        owner,
        orientation: 'vertical',
        powerModifier: 0,
        playedTurn: 0,
        cantStandNextTurn: false,
        cantColorCallThisTurn: false,
        cantAttackThisTurn: false,
        cantBlockThisTurn: false,
        allColorsThisTurn: false,
        underCards: [],
      });
    }
  }
  return shuffle(instances, rng);
}

function buildColorLine(owner: PlayerId, rng: Rng): ColorCard[] {
  const colors = shuffle([...SEVEN_COLORS], rng);
  return colors.map((color, idx) => ({
    id: `${owner}-color-${idx + 1}`,
    color,
    faceUp: false,
  }));
}

function addLog(
  state: GameState,
  message: string,
  meta?: Omit<GameLogEntry, 'id' | 'turn' | 'message'>,
): void {
  state.logs.push({
    id: state.nextLogId++,
    turn: state.turn,
    message,
    ...meta,
  });
  if (state.logs.length > 400) {
    state.logs = state.logs.slice(-400);
  }
}

function setReveal(state: GameState, title: string, cardIds: string[]): void {
  if (cardIds.length === 0) return;
  state.lastReveal = {
    id: state.nextLogId++,
    title,
    cardIds,
  };
}

export function getEffectivePower(
  player: PlayerState,
  instance: CardInstance,
  isOpponentTurn = false,
): number {
  const def = getCardDef(instance.cardId);
  let bonus = instance.powerModifier;

  // 倉持めると Lv1 (NJ-BP01-101): 自Lv3以上#特異性ライバーがいれば+2000
  if (def.id === 'NJ-BP01-101') {
    const hasLv3 = player.field.some((c) => {
      const d = getCardDef(c.cardId);
      return d.level >= 3 && d.tags.includes('#特異性');
    });
    if (hasLv3) bonus += 2000;
  }

  // 獅子堂あかり Lv1 (NJ-BP01-106): 相手ターン中ヨコなら「獅子堂あかり」以外の自#特異性全員+1000
  if (isOpponentTurn && def.tags.includes('#特異性') && def.name !== '獅子堂あかり') {
    const akariCount = player.field.filter(
      (c) => c.cardId === 'NJ-BP01-106' && c.orientation === 'horizontal',
    ).length;
    bonus += akariCount * 1000;
  }

  return Math.max(0, (def.power ?? 0) + bonus);
}

function checkDeckOut(state: GameState, depletedPlayerId: PlayerId): boolean {
  const me = state.players[depletedPlayerId];
  const oppId = opponentOf(depletedPlayerId);
  const opp = state.players[oppId];

  if (me.deck.length > 0) return false;

  if (me.nijiArea.length > opp.nijiArea.length) {
    state.winner = depletedPlayerId;
    state.winReason = `${me.name} の山札が0枚になり、にじエリア枚数差 (${me.nijiArea.length} vs ${opp.nijiArea.length}) で ${me.name} の勝利！`;
  } else if (opp.nijiArea.length > me.nijiArea.length) {
    state.winner = oppId;
    state.winReason = `${me.name} の山札が0枚になり、にじエリア枚数差 (${opp.nijiArea.length} vs ${me.nijiArea.length}) で ${opp.name} の勝利！`;
  } else {
    state.winner = oppId;
    state.winReason = `${me.name} の山札が0枚になり、にじエリア同数 (${me.nijiArea.length}枚) のため ${opp.name} の勝利！`;
  }
  state.phase = 'gameover';
  addLog(state, state.winReason);
  return true;
}

function drawCards(
  state: GameState,
  playerId: PlayerId,
  count: number,
): number {
  const player = state.players[playerId];
  let drawn = 0;
  for (let i = 0; i < count; i++) {
    const card = player.deck.pop();
    if (!card) break;
    player.hand.push(card);
    drawn++;
    if (player.deck.length === 0) {
      checkDeckOut(state, playerId);
      break;
    }
  }
  return drawn;
}

function millTopCard(state: GameState, playerId: PlayerId): CardInstance | null {
  const player = state.players[playerId];
  const card = player.deck.pop();
  if (!card) return null;
  resetInstanceForLog(card);
  player.log.push(card);
  if (player.deck.length === 0) {
    checkDeckOut(state, playerId);
  }
  return card;
}

// フィールドのカードが自分の効果によってログに置かれた時の共通処理（でびでび・でびる SR 誘発対応）
function sendOwnFieldCardToLogByEffect(
  state: GameState,
  ownerId: PlayerId,
  card: CardInstance,
): void {
  const owner = state.players[ownerId];
  const opp = state.players[opponentOf(ownerId)];
  const def = getCardDef(card.cardId);

  owner.field = owner.field.filter((c) => c.instanceId !== card.instanceId);
  resetInstanceForLog(card);
  owner.log.push(card);

  // NJ-BP01-019 でびでび・でびる: 自分の効果でログに置かれた時、相手1枚ヨコ＆フリーズ
  if (def.id === 'NJ-BP01-019' && opp.field.length > 0) {
    enqueueChoice(state, {
      id: `choice-${state.nextLogId++}`,
      playerId: ownerId,
      title: '😈【でびでび・でびる】ヨコ＆次ターンタテ不可にする相手ライバーを選択',
      description:
        '相手のライバー1枚を選び、ヨコにして次のターンタテ不可にします。',
      kind: 'pick_from_cards',
      cards: [...opp.field],
      canSkip: false,
      continuation: {
        type: 'pick_opp_field_effect',
        label: 'でびでび・でびる',
        effectKind: 'rest_and_cant_stand',
      },
    });
  }

  // NJ-BP01-113 魔使マオ: 自分の効果でログに置かれた時、相手のLv1以下のライバー1枚を手札に戻してもよい
  if (def.id === 'NJ-BP01-113') {
    const lv1Cands = opp.field.filter((c) => getCardDef(c.cardId).level <= 1);
    if (lv1Cands.length > 0) {
      enqueueChoice(state, {
        id: `choice-${state.nextLogId++}`,
        playerId: ownerId,
        title: '🔮【魔使マオ】手札に戻す相手のLv1以下ライバーを選択（任意）',
        description:
          '相手のLv1以下のライバー1枚を選び、手札に戻せます（スキップ可能）。',
        kind: 'pick_from_cards',
        cards: lv1Cands,
        canSkip: true,
        continuation: {
          type: 'pick_opp_field_effect',
          label: '魔使マオ',
          effectKind: 'bounce_to_hand',
        },
      });
    }
  }
}

// デッキ上3枚公開→デッキ下に置き、すべて同じLvか判定（舞元啓介=Lv3扱い）
function revealTop3SameLevel(state: GameState, playerId: PlayerId): boolean {
  const player = state.players[playerId];
  const revealed: CardInstance[] = [];
  for (let i = 0; i < 3; i++) {
    const c = player.deck.pop();
    if (c) revealed.push(c);
  }
  if (revealed.length === 0) return false;
  const lvs = revealed.map((c) => getDeckLevel(c));
  const names = revealed.map(
    (c, idx) => `${getCardDef(c.cardId).name}(Lv${lvs[idx]})`,
  );
  player.deck.unshift(...revealed);
  const allSame = revealed.length === 3 && lvs[0] === lvs[1] && lvs[1] === lvs[2];
  setReveal(
    state,
    `🎲 ${player.name} がデッキ上3枚を公開 (${allSame ? '同Lv達成！' : '不一致'})`,
    revealed.map((c) => c.cardId),
  );
  addLog(
    state,
    `🎲 デッキ上3枚公開: [${names.join(', ')}] → ${allSame ? 'すべて同Lv達成！' : '不一致'}`,
  );
  return allSame;
}

// デッキ上3枚公開→デッキ下に置き、Lv3判定を行う（舞元啓介=Lv3扱い）
function revealTop3CheckLv3(
  state: GameState,
  playerId: PlayerId,
): { count: number; allLv3: boolean; hasNonLv3: boolean } {
  const player = state.players[playerId];
  const revealed: CardInstance[] = [];
  for (let i = 0; i < 3; i++) {
    const c = player.deck.pop();
    if (c) revealed.push(c);
  }
  if (revealed.length === 0) {
    return { count: 0, allLv3: false, hasNonLv3: false };
  }
  const lvs = revealed.map((c) => getDeckLevel(c));
  const names = revealed.map(
    (c, idx) => `${getCardDef(c.cardId).name}(Lv${lvs[idx]})`,
  );
  player.deck.unshift(...revealed);
  const allLv3 = lvs.every((lv) => lv === 3);
  const hasNonLv3 = lvs.some((lv) => lv !== 3);
  setReveal(
    state,
    `🎲 ${player.name} がデッキ上${revealed.length}枚を公開 (${allLv3 ? 'すべてLv3！' : 'Lv3以外あり'})`,
    revealed.map((c) => c.cardId),
  );
  addLog(
    state,
    `🎲 デッキ上${revealed.length}枚公開: [${names.join(', ')}] → ${allLv3 ? 'すべてLv3！' : 'Lv3以外あり'}`,
  );
  return { count: revealed.length, allLv3, hasNonLv3 };
}

function revealOneColorCard(
  state: GameState,
  targetPlayerId: PlayerId,
  specificId?: string,
): { colorCard: ColorCard; wasFaceDown: boolean } | null {
  const target = state.players[targetPlayerId];
  const cc = specificId
    ? target.colorLine.find((c) => c.id === specificId)
    : target.colorLine.find((c) => !c.faceUp);
  if (!cc) return null;
  const wasFaceDown = !cc.faceUp;
  cc.faceUp = true;
  if (wasFaceDown) {
    addLog(
      state,
      `${target.name} のカラーカード【${COLOR_LABELS[cc.color]}】が表になりました！`,
    );
    if (state.activePlayer !== targetPlayerId && state.winner === null) {
      triggerChannelOnColorReveal(state, targetPlayerId, cc);
    }
  }
  return { colorCard: cc, wasFaceDown };
}

function enqueueChoice(state: GameState, choice: PendingChoice): void {
  if (!state.pendingChoice) {
    state.pendingChoice = choice;
  } else {
    state.pendingChoiceQueue.push(choice);
  }
}

function advanceChoiceQueue(state: GameState): void {
  while (!state.pendingChoice && state.pendingChoiceQueue.length > 0) {
    const next = state.pendingChoiceQueue.shift() ?? null;
    if (!next) break;
    if (next.continuation.type === 'pick_opp_field_effect') {
      const opp = state.players[opponentOf(next.playerId)];
      const liveIds = new Set(opp.field.map((c) => c.instanceId));
      const filtered = next.cards.filter((c) => liveIds.has(c.instanceId));
      if (filtered.length === 0) continue;
      next.cards = filtered;
    } else if (next.continuation.type === 'pick_field_effect') {
      const me = state.players[next.playerId];
      const liveIds = new Set(me.field.map((c) => c.instanceId));
      const filtered = next.cards.filter((c) => liveIds.has(c.instanceId));
      if (filtered.length === 0) continue;
      next.cards = filtered;
    }
    state.pendingChoice = next;
  }
  if (!state.pendingChoice && state.phase === 'end' && state.winner === null) {
    finishEndTurn(state);
  }
}

function placeCardInSetArea(
  state: GameState,
  player: PlayerState,
  card: CardInstance,
): void {
  if (player.setArea) {
    resetInstanceForLog(player.setArea);
    player.log.push(player.setArea);
  }
  resetInstanceForLog(card);
  player.setArea = card;
  addLog(
    state,
    `🃏 ${player.name} がカードを1枚セットエリアに置きました。`,
  );
}

function lookTop3ToSet(
  state: GameState,
  me: PlayerState,
  label: string,
): void {
  if (me.deck.length === 0) return;
  const top3: CardInstance[] = [];
  for (let i = 0; i < 3; i++) {
    const c = me.deck.pop();
    if (c) top3.push(c);
  }
  if (top3.length === 0) return;
  enqueueChoice(state, {
    id: `choice-${state.nextLogId++}`,
    playerId: me.id,
    title: `🃏【${label}】セットエリアに置くカードを選択（1枚まで）`,
    description:
      'デッキ上3枚から1枚までをセットエリアに置き（既存セットはログへ）、残りを好きな順番でデッキの下に置きます。',
    kind: 'pick_from_cards',
    cards: top3,
    canSkip: true,
    continuation: {
      type: 'optional_zone_pick',
      label,
      sourceZone: 'top3',
      actionKind: 'put_to_set',
      returnRemainingTo: 'bottom',
    },
  });
}

function createEffectContext(state: GameState): EffectContext {
  return {
    state,
    addLog: (msg) => addLog(state, msg),
    setReveal: (title, cardIds) => setReveal(state, title, cardIds),
    setPendingChoice: (choice) => {
      enqueueChoice(state, choice);
    },
    drawCards: (pid, cnt) => drawCards(state, pid, cnt),
    millTopCard: (pid) => millTopCard(state, pid),
    revealOneColorCard: (pid, specificId) =>
      revealOneColorCard(state, pid, specificId),
    revealTop3SameLevel: (pid) => revealTop3SameLevel(state, pid),
    revealTop3CheckLv3: (pid) => revealTop3CheckLv3(state, pid),
    getDeckLevel,
    standCard: (pid, card) => standCard(state, pid, card),
    sendOwnFieldCardToLogByEffect: (oid, card) =>
      sendOwnFieldCardToLogByEffect(state, oid, card),
    searchTop3ToHand: (me, pred, label) =>
      searchTop3ToHand(state, me, pred, label),
    applyEventEffect: (me, opp, def, tid) =>
      applyEventEffect(state, me, opp, def, tid),
    applyLiverOnPlay: (me, opp, card, def, tid) =>
      applyLiverOnPlay(state, me, opp, card, def, tid),
    getEffectivePower,
    allColorCardsFaceUp,
    checkDeckOut: (pid) => checkDeckOut(state, pid),
    resetInstanceForLog,
    hasSharedTag,
    shuffleDeck: (pid) => {
      state.players[pid].deck = shuffle(state.players[pid].deck);
    },
    spCallHiddenColor: (me, card) => {
      const opp = state.players[opponentOf(me.id)];
      const hiddenCC = opp.colorLine.find((cc) => !cc.faceUp);
      if (hiddenCC) {
        resolveColorCall(state, me.id, card, hiddenCC.id, true);
      }
    },
    lookTop3ToSet: (me, label) => lookTop3ToSet(state, me, label),
    placeCardInSetArea: (player, card) => placeCardInSetArea(state, player, card),
  };
}

function triggerChannelOnColorReveal(
  state: GameState,
  ownerId: PlayerId,
  revealedCard: ColorCard,
): void {
  const owner = state.players[ownerId];
  const opp = state.players[opponentOf(ownerId)];

  if (!owner.channel.triggerColors.includes(revealedCard.color)) {
    return;
  }

  addLog(
    state,
    `⚡【トリガー発動】${owner.channel.name} (${COLOR_LABELS[revealedCard.color]})！`,
  );

  getCardEffect(owner.channel.id)?.onTrigger?.(
    createEffectContext(state),
    owner,
    opp,
    revealedCard,
  );
}

function standCard(state: GameState, playerId: PlayerId, card: CardInstance): void {
  if (card.orientation === 'vertical') return;
  card.orientation = 'vertical';
  const player = state.players[playerId];
  const opp = state.players[opponentOf(playerId)];
  getCardEffect(card.cardId)?.onStand?.(
    createEffectContext(state),
    player,
    opp,
    card,
  );
}

function allColorCardsFaceUp(player: PlayerState): boolean {
  return player.colorLine.every((c) => c.faceUp);
}

function resolveColorCall(
  state: GameState,
  callerPlayerId: PlayerId,
  caller: CardInstance,
  targetColorCardId: string,
  isSpCall: boolean,
): void {
  const me = state.players[callerPlayerId];
  const oppId = opponentOf(callerPlayerId);
  const opp = state.players[oppId];

  const colorCard = opp.colorLine.find((c) => c.id === targetColorCardId);
  if (!colorCard) return;

  const callerDef = getCardDef(caller.cardId);

  // 石神のぞみチャンネル (NJ-BP01-091): ターン1回、Lv2 #特異性がカラーコールした時、相手カラー1枚表
  if (
    !isSpCall &&
    me.channel.id === 'NJ-BP01-091' &&
    !me.channelUsedThisTurn &&
    callerDef.level === 2 &&
    callerDef.tags.includes('#特異性')
  ) {
    me.channelUsedThisTurn = true;
    addLog(state, `【石神のぞみチャンネル】Lv2 #特異性コール時効果！`);
    revealOneColorCard(state, oppId);
    if (state.winner !== null) return;
  }

  const wasFaceDown = !colorCard.faceUp;
  colorCard.faceUp = true;

  const colorLabel = COLOR_LABELS[colorCard.color];
  const matched =
    caller.allColorsThisTurn || callerDef.colors.includes(colorCard.color);
  const prefix = isSpCall ? '✨SPコール' : '🌈カラーコール';

  if (matched) {
    opp.colorLine = opp.colorLine.filter((c) => c.id !== colorCard.id);
    me.nijiArea.push(colorCard);
    addLog(
      state,
      `${prefix}成功！【${callerDef.name}】が【${colorLabel}】を獲得！(にじエリア ${me.nijiArea.length}/7)`,
    );
  } else {
    addLog(
      state,
      `💨 ${prefix}失敗…【${callerDef.name}】でめくった色は【${colorLabel}】でした（表向きのまま残留）。`,
    );
  }

  if (me.nijiArea.length >= 7) {
    state.winner = me.id;
    state.winReason = `🌈 ${me.name} がにじエリアに7色すべてを揃えて虹を完成させました！${me.name} の勝利！`;
    state.phase = 'gameover';
    addLog(state, state.winReason);
    return;
  }

  // 公式ルール順: まずターンプレイヤーのカラーコール成功時効果を発動し、その後に相手トリガーを発動
  if (matched) {
    // === カラーコール成功時効果 ===
    getCardEffect(callerDef.id)?.onColorCall?.(
      createEffectContext(state),
      me,
      opp,
      caller,
      callerDef,
    );
    if (
      callerDef.id === 'NJ-SD04-005' &&
      !me.usedOncePerTurnIds.includes(caller.instanceId) &&
      allColorCardsFaceUp(opp)
    ) {
      const allies = me.field.filter((c) => {
        const d = getCardDef(c.cardId);
        return (
          c.orientation === 'horizontal' &&
          d.name !== '加賀美ハヤト' &&
          hasSharedTag(callerDef, d)
        );
      });
      if (allies.length === 1) {
        me.usedOncePerTurnIds.push(caller.instanceId);
        addLog(
          state,
          `【カラーコール成功時】加賀美ハヤトの効果で【${getCardDef(allies[0]!.cardId).name}】をタテに！`,
        );
        standCard(state, me.id, allies[0]!);
      } else if (allies.length >= 2) {
        me.usedOncePerTurnIds.push(caller.instanceId);
        enqueueChoice(state, {
          id: `choice-${state.nextLogId++}`,
          playerId: me.id,
          title: '【加賀美ハヤト】タテにするライバーを1枚選択',
          description: '同じ#を持つ「加賀美ハヤト」以外の自分のライバー1枚をタテにします。',
          kind: 'pick_from_cards',
          cards: allies,
          canSkip: false,
          continuation: {
            type: 'pick_field_effect',
            label: '加賀美ハヤト',
            effectKind: 'stand_one',
          },
        });
      }
    }

    // NJ-SD04-009 葉加瀬冬雪 SDR: ターン1回、ログのLv2以下#エンカウンターイベント1枚発動してもよい
    if (
      callerDef.id === 'NJ-SD04-009' &&
      !me.usedOncePerTurnIds.includes(caller.instanceId)
    ) {
      const cands = me.log.filter((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'event' && d.level <= 2 && d.tags.includes('#エンカウンター');
      });
      if (cands.length > 0) {
        me.usedOncePerTurnIds.push(caller.instanceId);
        enqueueChoice(state, {
          id: `choice-${state.nextLogId++}`,
          playerId: me.id,
          title: '🧪【葉加瀬冬雪】ログのイベントを発動してもよい',
          description: '発動するLv2以下の#エンカウンターイベントを選ぶか、スキップできます。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: true,
          continuation: {
            type: 'optional_zone_pick',
            label: '葉加瀬冬雪',
            sourceZone: 'log',
            actionKind: 'cast_event_to_bottom',
          },
        });
      }
    }

    // NJ-BP01-068 篠宮ゆの SR: 他#学園1枚タテ
    if (
      callerDef.id === 'NJ-BP01-068' &&
      !me.usedOncePerTurnIds.includes(caller.instanceId)
    ) {
      const allies = me.field.filter((c) => {
        const d = getCardDef(c.cardId);
        return (
          c.orientation === 'horizontal' &&
          d.name !== '篠宮ゆの' &&
          d.tags.includes('#学園')
        );
      });
      if (allies.length === 1) {
        me.usedOncePerTurnIds.push(caller.instanceId);
        addLog(
          state,
          `【カラーコール成功時】篠宮ゆのの効果で【${getCardDef(allies[0]!.cardId).name}】をタテに！`,
        );
        standCard(state, me.id, allies[0]!);
      } else if (allies.length >= 2) {
        me.usedOncePerTurnIds.push(caller.instanceId);
        enqueueChoice(state, {
          id: `choice-${state.nextLogId++}`,
          playerId: me.id,
          title: '【篠宮ゆの】タテにする#学園ライバーを1枚選択',
          description: '「篠宮ゆの」以外の自分の#学園ライバー1枚をタテにします。',
          kind: 'pick_from_cards',
          cards: allies,
          canSkip: false,
          continuation: {
            type: 'pick_field_effect',
            label: '篠宮ゆの',
            effectKind: 'stand_one',
          },
        });
      }
    }

    // NJ-BP01-072 城瀬いすみ SR: 相手カラー2枚表
    if (
      callerDef.id === 'NJ-BP01-072' &&
      !me.usedOncePerTurnIds.includes(caller.instanceId)
    ) {
      me.usedOncePerTurnIds.push(caller.instanceId);
      addLog(state, `【カラーコール成功時】城瀬いすみの効果で相手カラー2枚を表にします！`);
      revealOneColorCard(state, oppId);
      if (state.winner === null) revealOneColorCard(state, oppId);
    }

    // NJ-BP01-075 皇れお Lv3: ログLv0 #学園登場してもよい
    if (
      callerDef.id === 'NJ-BP01-075' &&
      !me.usedOncePerTurnIds.includes(caller.instanceId) &&
      me.field.length < 5
    ) {
      const cands = me.log.filter((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'liver' && d.level === 0 && d.tags.includes('#学園');
      });
      if (cands.length > 0) {
        me.usedOncePerTurnIds.push(caller.instanceId);
        enqueueChoice(state, {
          id: `choice-${state.nextLogId++}`,
          playerId: me.id,
          title: '【皇れお】ログのLv0 #学園を登場させてもよい',
          description: '登場させるライバーを選ぶか、スキップできます。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: true,
          continuation: {
            type: 'optional_zone_pick',
            label: '皇れお',
            sourceZone: 'log',
            actionKind: 'summon_vertical',
          },
        });
      }
    }

    // NJ-BP01-078 花籠つばさ SR: ログの「学園の校章」発動してもよい
    if (
      callerDef.id === 'NJ-BP01-078' &&
      !me.usedOncePerTurnIds.includes(caller.instanceId)
    ) {
      const cands = me.log.filter((c) => getCardDef(c.cardId).name === '学園の校章');
      if (cands.length > 0) {
        me.usedOncePerTurnIds.push(caller.instanceId);
        enqueueChoice(state, {
          id: `choice-${state.nextLogId++}`,
          playerId: me.id,
          title: '【花籠つばさ】ログの「学園の校章」を発動してもよい',
          description: '発動してデッキ下に戻すか、スキップできます。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: true,
          continuation: {
            type: 'optional_zone_pick',
            label: '花籠つばさ',
            sourceZone: 'log',
            actionKind: 'cast_event_to_bottom',
          },
        });
      }
    }

    // NJ-BP01-097 石神 / 103 倉持 / 107 獅子堂 (Lv2 #特異性 R): 手札に戻してもよい（任意確認！）
    if (
      ['NJ-BP01-097', 'NJ-BP01-103', 'NJ-BP01-107'].includes(callerDef.id) &&
      me.deck.length > 0
    ) {
      enqueueChoice(state, {
        id: `choice-${state.nextLogId++}`,
        playerId: me.id,
        title: `🔄【${callerDef.name}】手札に戻して入れ替え登場を発動しますか？`,
        description:
          'このカードを手札に戻してもよい。戻した場合、デッキ上3枚を見てLv4以下の#特異性ライバー1枚までをヨコで登場させます。',
        kind: 'confirm',
        cards: [caller],
        canSkip: true,
        continuation: {
          type: 'confirm_optional',
          label: callerDef.name,
          effectKind: 'tokui_lv2_swap',
          sourceInstanceId: caller.instanceId,
        },
      });
    }

    // アンコールステージ (NJ-SD04-016): 任意確認
    if (
      me.stage &&
      me.stage.cardId === 'NJ-SD04-016' &&
      callerDef.tags.includes('#エンカウンター') &&
      allColorCardsFaceUp(opp) &&
      me.field.length < 5
    ) {
      const hasCand = me.log.some((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'liver' && d.level <= 3 && d.tags.includes('#エンカウンター');
      });
      if (hasCand) {
        enqueueChoice(state, {
          id: `choice-${state.nextLogId++}`,
          playerId: me.id,
          title: '🏟️【アンコールステージ】ログに置いて発動しますか？',
          description:
            'アンコールステージをログに置き、ログのLv3以下の#エンカウンターライバー1枚を登場させます。',
          kind: 'confirm',
          cards: [me.stage],
          canSkip: true,
          continuation: {
            type: 'confirm_optional',
            label: 'アンコールステージ',
            effectKind: 'encore_stage',
            sourceInstanceId: me.stage.instanceId,
          },
        });
      }
    }

    // NJ-BP01-045 早瀬走 (R): カラーコール成功時、自身をログに置いてもよい。同じ#のLv5以下ライバー1枚をタテにする
    if (callerDef.id === 'NJ-BP01-045') {
      const standCands = me.field.filter((c) => {
        if (c.instanceId === caller.instanceId) return false;
        const d = getCardDef(c.cardId);
        return (
          c.orientation === 'horizontal' &&
          d.level <= 5 &&
          hasSharedTag(callerDef, d)
        );
      });
      if (standCands.length > 0) {
        enqueueChoice(state, {
          id: `choice-${state.nextLogId++}`,
          playerId: me.id,
          title: '🏃【早瀬走】ログに置いて味方をタテにしますか？',
          description:
            'このカードをログに置くことで、同じ#を持つ自分のLv5以下のライバー1枚をタテにします。',
          kind: 'confirm',
          cards: [caller],
          canSkip: true,
          continuation: {
            type: 'confirm_optional',
            label: '早瀬走',
            effectKind: 'hayase_cc_stand',
            sourceInstanceId: caller.instanceId,
          },
        });
      }
    }
  }

  // 裏向きから表になった場合、相手の指定色トリガー発動（ターンプレイヤーの効果の後）
  if (wasFaceDown && state.winner === null) {
    triggerChannelOnColorReveal(state, oppId, colorCard);
  }
}

function handleBattleDefeat(
  state: GameState,
  loserPlayerId: PlayerId,
  loserCard: CardInstance,
): void {
  const loserPlayer = state.players[loserPlayerId];
  const loserDef = getCardDef(loserCard.cardId);
  const isOppTurn = state.activePlayer !== loserPlayerId;

  // NJ-BP01-108 獅子堂あかり SR: 相手攻撃でログに置かれる際（ターン初回）、手札の#特異性1枚を身代わりにしてもよい
  if (
    isOppTurn &&
    loserDef.id === 'NJ-BP01-108' &&
    !loserPlayer.usedOncePerTurnIds.includes(loserCard.instanceId)
  ) {
    const subCands = loserPlayer.hand.filter((c) =>
      getCardDef(c.cardId).tags.includes('#特異性'),
    );
    if (subCands.length > 0) {
      enqueueChoice(state, {
        id: `choice-${state.nextLogId++}`,
        playerId: loserPlayerId,
        title: '🛡️【獅子堂あかり】手札の#特異性1枚を身代わりにして場に残しますか？',
        description:
          'ログに置く手札の#特異性カードを選ぶと場に残ります。スキップすると獅子堂あかりがログに置かれます。',
        kind: 'pick_from_hand',
        cards: [...loserPlayer.hand],
        eligibleIds: subCands.map((c) => c.instanceId),
        canSkip: true,
        continuation: {
          type: 'discard_hand_for_effect',
          label: '獅子堂あかり',
          effectKind: 'akari_substitute',
          sourceInstanceId: loserCard.instanceId,
        },
      });
      return;
    }
  }

  finishBattleDefeat(state, loserPlayerId, loserCard);
}

function finishBattleDefeat(
  state: GameState,
  loserPlayerId: PlayerId,
  loserCard: CardInstance,
): void {
  const loserPlayer = state.players[loserPlayerId];
  const oppId = opponentOf(loserPlayerId);
  const loserDef = getCardDef(loserCard.cardId);
  const isOppTurn = state.activePlayer !== loserPlayerId;

  loserPlayer.field = loserPlayer.field.filter(
    (c) => c.instanceId !== loserCard.instanceId,
  );
  resetInstanceForLog(loserCard);

  // 宣言的／レジストリ登録されたバトル敗北時フック（ステージ・チャンネル・敗北カード自身）
  const battleLoseCtx = createEffectContext(state);
  const oppPlayer = state.players[oppId];
  if (
    loserPlayer.stage &&
    getCardEffect(loserPlayer.stage.cardId)?.onBattleLose?.(
      battleLoseCtx,
      loserPlayer,
      oppPlayer,
      loserCard,
      loserDef,
      isOppTurn,
      loserPlayer.stage,
    )
  ) {
    return;
  }
  if (
    getCardEffect(loserPlayer.channel.id)?.onBattleLose?.(
      battleLoseCtx,
      loserPlayer,
      oppPlayer,
      loserCard,
      loserDef,
      isOppTurn,
    )
  ) {
    return;
  }
  if (
    getCardEffect(loserDef.id)?.onBattleLose?.(
      battleLoseCtx,
      loserPlayer,
      oppPlayer,
      loserCard,
      loserDef,
      isOppTurn,
      loserCard,
    )
  ) {
    return;
  }

  // NJ-BP01-089 学園の保健室: 相手ターン中、#学園がバトルでログに置かれた時、ステージをログに置いてヨコ復活
  if (
    isOppTurn &&
    loserPlayer.stage?.cardId === 'NJ-BP01-089' &&
    loserDef.tags.includes('#学園') &&
    loserPlayer.field.length < 5
  ) {
    const stg = loserPlayer.stage;
    loserPlayer.stage = null;
    resetInstanceForLog(stg);
    loserPlayer.log.push(stg);
    loserCard.orientation = 'horizontal';
    loserCard.playedTurn = state.turn;
    loserPlayer.field.push(loserCard);
    addLog(
      state,
      `🏥【学園の保健室】発動！【${loserDef.name}】がヨコで即復帰しました！`,
    );
    return;
  }

  // NJ-BP01-029 あくまのす: 相手ターン中、「でびでび・でびる」をこの下へ。3枚以上でログLv3以下でびるヨコ登場
  if (
    isOppTurn &&
    loserPlayer.stage?.cardId === 'NJ-BP01-029' &&
    loserDef.name === 'でびでび・でびる'
  ) {
    loserPlayer.stage.underCards.push(loserCard);
    addLog(
      state,
      `😈【あくまのす】倒れた【でびでび・でびる】を下に置きました (${loserPlayer.stage.underCards.length}/3)。`,
    );
    if (loserPlayer.stage.underCards.length >= 3) {
      const stg = loserPlayer.stage;
      loserPlayer.stage = null;
      loserPlayer.log.push(...stg.underCards);
      resetInstanceForLog(stg);
      loserPlayer.log.push(stg);
      const cands = loserPlayer.log.filter((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'liver' && d.level <= 3 && d.name === 'でびでび・でびる';
      });
      if (cands.length > 0 && loserPlayer.field.length < 5) {
        enqueueChoice(state, {
          id: `choice-${state.nextLogId++}`,
          playerId: loserPlayerId,
          title: '😈【あくまのす】3枚達成！ログからヨコで登場させる「でびでび・でびる」を選択',
          description: 'ログのLv3以下の「でびでび・でびる」1枚をヨコで登場させられます。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: true,
          continuation: {
            type: 'optional_zone_pick',
            label: 'あくまのす',
            sourceZone: 'log',
            actionKind: 'summon_horizontal',
          },
        });
      }
    }
    return;
  }

  // 笹木咲チャンネル (NJ-SD03-001)
  if (
    loserPlayer.channel.id === 'NJ-SD03-001' &&
    isOppTurn &&
    !loserPlayer.channelUsedThisTurn
  ) {
    loserPlayer.channelUsedThisTurn = true;
    loserPlayer.channelUnderCards.push(loserCard);
    addLog(
      state,
      `【笹木咲チャンネル】バトルで倒れた【${loserDef.name}】をチャンネルの下に置きました (${loserPlayer.channelUnderCards.length}/3)。`,
    );
    if (loserPlayer.channelUnderCards.length >= 3) {
      loserPlayer.deck.unshift(...loserPlayer.channelUnderCards);
      loserPlayer.channelUnderCards = [];
      if (loserPlayer.hand.length < 5) {
        const drawn = drawCards(state, loserPlayerId, 5 - loserPlayer.hand.length);
        addLog(
          state,
          `【笹木咲チャンネル】下3枚達成！デッキ下に戻して ${drawn} 枚ドロー！`,
        );
      }
    }
  } else {
    loserPlayer.log.push(loserCard);
  }

  // NJ-BP01-035 赤羽葉子 SR: バトルでログに置かれた時、ログLv3以下#ゲーマーイベント発動→デッキ下
  if (loserDef.id === 'NJ-BP01-035' && state.winner === null) {
    const cands = loserPlayer.log.filter((c) => {
      const d = getCardDef(c.cardId);
      return d.type === 'event' && d.level <= 3 && d.tags.includes('#ゲーマー');
    });
    if (cands.length > 0) {
      enqueueChoice(state, {
        id: `choice-${state.nextLogId++}`,
        playerId: loserPlayerId,
        title: '👻【赤羽葉子破壊時】ログのLv3以下#ゲーマーイベントを発動してもよい',
        description: '発動してデッキ下に戻すイベントを選ぶか、スキップできます。',
        kind: 'pick_from_cards',
        cards: cands,
        canSkip: true,
        continuation: {
          type: 'optional_zone_pick',
          label: '赤羽葉子破壊時',
          sourceZone: 'log',
          actionKind: 'cast_event_to_bottom',
        },
      });
    }
  }

  // 相手ターン中バトル破壊時効果
  if (isOppTurn && state.winner === null) {
    if (loserDef.id === 'NJ-SD02-011' && loserPlayer.field.length < 5) {
      const cands = loserPlayer.log.filter((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'liver' && d.level === 0 && d.name === '葛葉';
      });
      if (cands.length > 0) {
        enqueueChoice(state, {
          id: `choice-${state.nextLogId++}`,
          playerId: loserPlayerId,
          title: '【相手ターン中破壊時】ログのLv0「葛葉」を登場させてもよい',
          description: '登場させるカードを選ぶか、スキップできます。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: true,
          continuation: {
            type: 'optional_zone_pick',
            label: '破壊時効果',
            sourceZone: 'log',
            actionKind: 'summon_vertical',
          },
        });
      }
    } else if (loserDef.id === 'NJ-SD04-013' && loserPlayer.field.length < 5) {
      const top3: CardInstance[] = [];
      for (let i = 0; i < 3; i++) {
        const c = loserPlayer.deck.pop();
        if (c) top3.push(c);
      }
      if (top3.length > 0) {
        const eligibleIds = top3
          .filter((c) => {
            const d = getCardDef(c.cardId);
            return d.type === 'liver' && d.level <= 2 && hasSharedTag(loserDef, d);
          })
          .map((c) => c.instanceId);
        enqueueChoice(state, {
          id: `choice-${state.nextLogId++}`,
          playerId: loserPlayerId,
          title: '【夜見れな破壊時】デッキ上3枚からLv2以下をヨコで登場させてもよい',
          description:
            '同じ#を持つLv2以下のライバー1枚までをヨコで登場させ、残りを好きな順番でデッキの下に置きます。',
          kind: 'pick_from_cards',
          cards: top3,
          eligibleIds,
          canSkip: true,
          continuation: {
            type: 'optional_zone_pick',
            label: '夜見れな',
            sourceZone: 'top3',
            actionKind: 'summon_horizontal',
            returnRemainingTo: 'bottom',
          },
        });
      }
      if (loserPlayer.deck.length === 0) checkDeckOut(state, loserPlayerId);
    } else if (loserDef.id === 'NJ-BP01-007') {
      // 剣持刀也 Lv1: ログに#弾丸ライバー4枚以上で相手カラー表
      const cnt = loserPlayer.log.filter((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'liver' && d.tags.includes('#弾丸');
      }).length;
      if (cnt >= 4) {
        addLog(state, `【剣持刀也破壊時】ログ#弾丸4枚以上！相手カラー表！`);
        revealOneColorCard(state, oppId);
      }
    } else if (loserDef.id === 'NJ-BP01-067') {
      // 篠宮ゆの Lv1: ログに#学園ライバー4枚以上で相手カラー表
      const cnt = loserPlayer.log.filter((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'liver' && d.tags.includes('#学園');
      }).length;
      if (cnt >= 4) {
        addLog(state, `【篠宮ゆの破壊時】ログ#学園4枚以上！相手カラー表！`);
        revealOneColorCard(state, oppId);
      }
    }
  }
}

function resolveBattle(
  state: GameState,
  attackerPlayerId: PlayerId,
  attacker: CardInstance,
  defenderPlayerId: PlayerId,
  defender: CardInstance,
): void {
  const atkPlayer = state.players[attackerPlayerId];
  const defPlayer = state.players[defenderPlayerId];
  const atkDef = getCardDef(attacker.cardId);
  const defDef = getCardDef(defender.cardId);

  // NJ-BP01-013 鷹宮リオン Lv2: ターン1回、他自ライバー被攻撃時にパワー+1000
  let tempDefBoost = 0;
  if (defDef.name !== '鷹宮リオン') {
    const rion = defPlayer.field.find(
      (c) =>
        c.cardId === 'NJ-BP01-013' &&
        !defPlayer.usedOncePerTurnIds.includes(c.instanceId),
    );
    if (rion) {
      defPlayer.usedOncePerTurnIds.push(rion.instanceId);
      tempDefBoost = 1000;
      addLog(state, `【鷹宮リオン支援】このバトル中【${defDef.name}】パワー+1000！`);
    }
  }

  const atkPower = getEffectivePower(atkPlayer, attacker, false);
  const defPower = getEffectivePower(defPlayer, defender, true) + tempDefBoost;

  addLog(
    state,
    `⚔️ ${atkPlayer.name} の【${atkDef.name}】(P${atkPower}) vs ${defPlayer.name} の【${defDef.name}】(P${defPower})！`,
  );

  if (atkPower > defPower) {
    addLog(state, `勝利！【${defDef.name}】を撃破！`);
    handleBattleDefeat(state, defenderPlayerId, defender);
    if (state.winner !== null) return;

    // NJ-BP01-095 アルス・アルマル: 相手ターン中、バトルでログに置かれた時、勝利した相手ライバーを手札に戻してもよい
    if (
      defDef.id === 'NJ-BP01-095' &&
      state.activePlayer === attackerPlayerId &&
      atkPlayer.field.some((c) => c.instanceId === attacker.instanceId)
    ) {
      enqueueChoice(state, {
        id: `choice-${state.nextLogId++}`,
        playerId: defenderPlayerId,
        title: '🪄【アルス・アルマル】勝利した相手ライバーを手札に戻しますか？',
        description: `バトルで勝利した相手の【${atkDef.name}】を手札に戻せます（スキップ可能）。`,
        kind: 'pick_from_cards',
        cards: [attacker],
        canSkip: true,
        continuation: {
          type: 'pick_opp_field_effect',
          label: 'アルス・アルマル',
          effectKind: 'bounce_to_hand',
        },
      });
    }

    // 月ノ美兎チャンネル
    if (atkPlayer.channel.id === 'NJ-SD01-001' && !atkPlayer.channelUsedThisTurn) {
      atkPlayer.channelUsedThisTurn = true;
      addLog(state, `【月ノ美兎チャンネル】バトル勝利時効果発動！`);
      revealOneColorCard(state, defenderPlayerId);
      if (state.winner !== null) return;
    }

    // 宣言的／レジストリ登録されたバトル勝利時効果
    getCardEffect(atkDef.id)?.onBattleWin?.(
      createEffectContext(state),
      atkPlayer,
      defPlayer,
      attacker,
      atkDef,
    );

    // NJ-BP01-030 4発の弾丸 (ステージ): ターン1回、#弾丸バトル勝利時に裏カラーへSPコール
    if (
      atkPlayer.stage?.cardId === 'NJ-BP01-030' &&
      !atkPlayer.stageUsedThisTurn &&
      atkDef.tags.includes('#弾丸')
    ) {
      const hiddenCC = defPlayer.colorLine.find((cc) => !cc.faceUp);
      if (hiddenCC) {
        atkPlayer.stageUsedThisTurn = true;
        addLog(state, `🔫【4発の弾丸】発動！裏カラーカードへSPコール！`);
        resolveColorCall(state, attackerPlayerId, attacker, hiddenCC.id, true);
        if (state.winner !== null) return;
      }
    }

    // NJ-BP01-023 夕陽リリ: ターン1回、他の#弾丸バトル勝利時、相手カラー表
    if (atkDef.tags.includes('#弾丸')) {
      const riri = atkPlayer.field.find(
        (c) =>
          c.cardId === 'NJ-BP01-023' &&
          c.instanceId !== attacker.instanceId &&
          !atkPlayer.usedOncePerTurnIds.includes(c.instanceId),
      );
      if (riri) {
        atkPlayer.usedOncePerTurnIds.push(riri.instanceId);
        addLog(state, `【夕陽リリ効果】#弾丸バトル勝利！相手カラー1枚表！`);
        revealOneColorCard(state, defenderPlayerId);
        if (state.winner !== null) return;
      }

      // NJ-BP01-021 伏見ガク: 他の自#弾丸がバトル勝利時（ログまたは手札にLv4以下「剣持刀也」がいれば発動可能）
      triggerFushimiGakuOnBulletWin(state, attackerPlayerId, attacker);
    }

    // SPコール持ち
    if (atkDef.hasSpCall) {
      const targetCC =
        defPlayer.colorLine.find(
          (cc) =>
            cc.faceUp &&
            (attacker.allColorsThisTurn || atkDef.colors.includes(cc.color)),
        ) ??
        defPlayer.colorLine.find((cc) => !cc.faceUp) ??
        defPlayer.colorLine[0];
      if (targetCC) {
        resolveColorCall(state, attackerPlayerId, attacker, targetCC.id, true);
        if (state.winner !== null) return;
      }
    }

    // NJ-BP01-008 剣持刀也 SR: バトル勝利時、他#弾丸1枚タテ
    if (atkDef.id === 'NJ-BP01-008') {
      const allies = atkPlayer.field.filter((c) => {
        const d = getCardDef(c.cardId);
        return (
          c.orientation === 'horizontal' &&
          d.name !== '剣持刀也' &&
          d.tags.includes('#弾丸')
        );
      });
      if (allies.length === 1) {
        addLog(
          state,
          `【剣持刀也勝利時】【${getCardDef(allies[0]!.cardId).name}】をタテに！`,
        );
        standCard(state, attackerPlayerId, allies[0]!);
      } else if (allies.length >= 2) {
        enqueueChoice(state, {
          id: `choice-${state.nextLogId++}`,
          playerId: attackerPlayerId,
          title: '【剣持刀也】タテにする#弾丸ライバーを1枚選択',
          description: '「剣持刀也」以外の自分の#弾丸ライバー1枚をタテにします。',
          kind: 'pick_from_cards',
          cards: allies,
          canSkip: false,
          continuation: {
            type: 'pick_field_effect',
            label: '剣持刀也',
            effectKind: 'stand_one',
          },
        });
      }
    }

    // 月ノ美兎 Lv2 (NJ-SD01-009): 任意
    if (atkDef.id === 'NJ-SD01-009' && atkPlayer.field.length < 5) {
      const cands = atkPlayer.log.filter((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'liver' && d.level === 0 && d.tags.includes('#JK');
      });
      if (cands.length > 0) {
        enqueueChoice(state, {
          id: `choice-${state.nextLogId++}`,
          playerId: attackerPlayerId,
          title: '【月ノ美兎】ログのLv0 #JKをヨコで登場させてもよい',
          description: '登場させるライバーを選ぶか、スキップできます。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: true,
          continuation: {
            type: 'optional_zone_pick',
            label: '月ノ美兎',
            sourceZone: 'log',
            actionKind: 'summon_horizontal',
          },
        });
      }
    }

    // 魔界ノりりむ Lv3 (NJ-SD03-013): 任意
    if (atkDef.id === 'NJ-SD03-013' && atkPlayer.field.length < 5) {
      const cands = atkPlayer.log.filter((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'liver' && d.level === 0 && d.tags.includes('#ゲーマー');
      });
      if (cands.length > 0) {
        enqueueChoice(state, {
          id: `choice-${state.nextLogId++}`,
          playerId: attackerPlayerId,
          title: '【魔界ノりりむ】ログのLv0 #ゲーマーをヨコで登場させてもよい',
          description: '登場させるライバーを選ぶか、スキップできます。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: true,
          continuation: {
            type: 'optional_zone_pick',
            label: '魔界ノりりむ',
            sourceZone: 'log',
            actionKind: 'summon_horizontal',
          },
        });
      }
    }

    // 本間ひまわり Lv7 (NJ-SD03-009)
    if (atkDef.id === 'NJ-SD03-009' && attacker.playedTurn === state.turn) {
      addLog(state, `【バトル勝利時】${atkDef.name} がタテに戻ります！`);
      standCard(state, attackerPlayerId, attacker);
    }

    // エクス・アルビオ Lv3 (NJ-SD02-009): 任意で手札1枚ログ→タテ
    if (
      atkDef.id === 'NJ-SD02-009' &&
      attacker.playedTurn === state.turn &&
      !atkPlayer.usedOncePerTurnIds.includes(attacker.instanceId) &&
      atkPlayer.hand.length > 0
    ) {
      atkPlayer.usedOncePerTurnIds.push(attacker.instanceId);
      enqueueChoice(state, {
        id: `choice-${state.nextLogId++}`,
        playerId: attackerPlayerId,
        title: '【エクス・アルビオ】手札1枚をログに置いてタテにしますか？',
        description: 'ログに置く手札1枚を選ぶか、発動しない（スキップ）を選べます。',
        kind: 'pick_from_hand',
        cards: [...atkPlayer.hand],
        canSkip: true,
        continuation: {
          type: 'discard_hand_for_effect',
          label: 'エクス・アルビオ',
          effectKind: 'stand_only',
          sourceInstanceId: attacker.instanceId,
        },
      });
    }
  } else if (atkPower < defPower) {
    addLog(state, `返り討ち！【${atkDef.name}】が撃破されました。`);
    handleBattleDefeat(state, attackerPlayerId, attacker);
    if (state.winner === null && defDef.tags.includes('#弾丸')) {
      triggerFushimiGakuOnBulletWin(state, defenderPlayerId, defender);
    }
  } else {
    addLog(state, `相打ち！両者のライバーが撃破されました。`);
    handleBattleDefeat(state, attackerPlayerId, attacker);
    handleBattleDefeat(state, defenderPlayerId, defender);
  }
}

function triggerFushimiGakuOnBulletWin(
  state: GameState,
  winnerPlayerId: PlayerId,
  winnerCard: CardInstance,
): void {
  const winnerPlayer = state.players[winnerPlayerId];
  if (winnerPlayer.hand.length === 0) return;
  const gaku = winnerPlayer.field.find(
    (c) =>
      c.cardId === 'NJ-BP01-021' && c.instanceId !== winnerCard.instanceId,
  );
  if (!gaku) return;
  const isLv4Kenmochi = (c: CardInstance) => {
    const d = getCardDef(c.cardId);
    return d.type === 'liver' && d.level <= 4 && d.name === '剣持刀也';
  };
  const hasKenInLog = winnerPlayer.log.some(isLv4Kenmochi);
  const hasKenInHand = winnerPlayer.hand.some(isLv4Kenmochi);
  if (!hasKenInLog && !hasKenInHand) return;

  enqueueChoice(state, {
    id: `choice-${state.nextLogId++}`,
    playerId: winnerPlayerId,
    title: '🦊【伏見ガク】手札1枚と自身をログに置いて「剣持刀也」を登場させますか？',
    description:
      'ログに置く手札を1枚選ぶと、伏見ガクもログに置き、ログのLv4以下の「剣持刀也」1枚を登場させます（スキップ可能）。',
    kind: 'pick_from_hand',
    cards: [...winnerPlayer.hand],
    canSkip: true,
    continuation: {
      type: 'discard_hand_for_effect',
      label: '伏見ガク',
      effectKind: 'fushimi_gaku_discard',
      sourceInstanceId: gaku.instanceId,
    },
  });
}

export interface CreateGameOptions {
  p1Name: string;
  p2Name: string;
  p1DeckId: string;
  p2DeckId: string;
  p1CustomDeck?: CustomDeckData;
  p2CustomDeck?: CustomDeckData;
  firstPlayer?: PlayerId;
  rng?: Rng;
}

export function createGameState(options: CreateGameOptions): GameState {
  const rng = options.rng ?? Math.random;
  const firstPlayer: PlayerId =
    options.firstPlayer ?? (rng() < 0.5 ? 'p1' : 'p2');

  const createPlayer = (
    id: PlayerId,
    name: string,
    deckId: string,
    customDeck?: CustomDeckData,
  ): PlayerState => {
    const validCustom =
      customDeck && validateDeck(customDeck).valid ? customDeck : undefined;
    const starter = getStarterDeck(deckId);
    const channel = validCustom
      ? getCardDef(validCustom.channelId, validCustom.channelArtId)
      : starter.channel;
    const deck = buildDeckInstances(id, deckId, rng, validCustom);
    const initialDraw = id === firstPlayer ? 5 : 7;
    const hand: CardInstance[] = [];
    for (let i = 0; i < initialDraw; i++) {
      const c = deck.pop();
      if (c) hand.push(c);
    }
    return {
      id,
      name,
      deckId: validCustom ? validCustom.id : starter.id,
      channel,
      channelUnderCards: [],
      channelUsedThisTurn: false,
      stageUsedThisTurn: false,
      usedOncePerTurnIds: [],
      deck,
      hand,
      field: [],
      stage: null,
      setArea: null,
      log: [],
      colorLine: buildColorLine(id, rng),
      nijiArea: [],
      mulliganDone: false,
    };
  };

  const p1 = createPlayer(
    'p1',
    options.p1Name,
    options.p1DeckId,
    options.p1CustomDeck,
  );
  const p2 = createPlayer(
    'p2',
    options.p2Name,
    options.p2DeckId,
    options.p2CustomDeck,
  );

  const state: GameState = {
    turn: 1,
    firstPlayer,
    activePlayer: firstPlayer,
    phase: 'mulligan',
    players: { p1, p2 },
    pendingBlock: null,
    pendingChoice: null,
    pendingChoiceQueue: [],
    lastReveal: null,
    winner: null,
    winReason: null,
    logs: [],
    nextLogId: 1,
  };

  const firstName = state.players[firstPlayer].name;
  const secondName = state.players[opponentOf(firstPlayer)].name;
  addLog(
    state,
    `対戦開始！先攻: ${firstName} (初期手札5枚) / 後攻: ${secondName} (初期手札7枚)`,
  );

  return state;
}

function cloneState(state: GameState): GameState {
  return structuredClone(state);
}

function runStartPhase(state: GameState): void {
  if (state.winner !== null) return;
  const active = state.players[state.activePlayer];

  for (const pid of ['p1', 'p2'] as const) {
    state.players[pid].channelUsedThisTurn = false;
    state.players[pid].stageUsedThisTurn = false;
    state.players[pid].usedOncePerTurnIds = [];
  }

  if (state.turn <= 2) {
    addLog(
      state,
      `--- ターン${state.turn}: ${active.name} のターン (初回スタートフェイズスキップ) ---`,
    );
    state.phase = 'main';
    return;
  }

  state.phase = 'start';
  addLog(state, `--- ターン${state.turn}: ${active.name} のターン ---`);

  for (const card of active.field) {
    if (card.cantStandNextTurn) {
      card.cantStandNextTurn = false;
      addLog(
        state,
        `❄️ 【${getCardDef(card.cardId).name}】は効果によりタテになりませんでした。`,
      );
    } else if (card.orientation === 'horizontal') {
      standCard(state, state.activePlayer, card);
    }
  }
  if (active.stage) {
    active.stage.orientation = 'vertical';
  }

  if (state.winner === null) {
    const drawNeeded = active.hand.length < 5 ? 5 - active.hand.length : 1;
    const drawn = drawCards(state, state.activePlayer, drawNeeded);
    if (drawn > 0) {
      addLog(
        state,
        `${active.name} がスタートフェイズで ${drawn} 枚ドロー (手札 ${active.hand.length} 枚)`,
      );
    }
  }

  if (state.winner === null) {
    state.phase = 'main';
  }
}

function endTurn(state: GameState): void {
  if (state.winner !== null) return;

  state.phase = 'end';
  const active = state.players[state.activePlayer];

  if (active.channel.id === 'NJ-SD04-001') {
    const restingLv1s = active.field.filter(
      (c) => c.orientation === 'horizontal' && getCardDef(c.cardId).level <= 1,
    );
    const faceDownSelf = active.colorLine.find((c) => !c.faceUp);
    if (restingLv1s.length > 0 && faceDownSelf) {
      enqueueChoice(state, {
        id: `choice-${state.nextLogId++}`,
        playerId: active.id,
        title: '【加賀美ハヤトチャンネル】ターン終了時にタテにするライバーを選択',
        description:
          '自分の裏向きカラーカード1枚を表にし、ヨコのLv1以下のライバー1枚をタテにできます（スキップ可能）。',
        kind: 'pick_from_cards',
        cards: restingLv1s,
        canSkip: true,
        continuation: {
          type: 'pick_field_effect',
          label: '加賀美ハヤトチャンネル',
          effectKind: 'kagami_ch_end_stand',
        },
      });
    }
  }

  // NJ-BP01-121 おせき班チャンネル: 自分のターン終了時、自#Brown1枚をログに置き、Lv+1の手札#Brownをヨコ登場
  if (active.channel.id === 'NJ-BP01-121') {
    const brownField = active.field.filter((c) =>
      getCardDef(c.cardId).tags.includes('#Brown'),
    );
    if (brownField.length > 0) {
      enqueueChoice(state, {
        id: `choice-${state.nextLogId++}`,
        playerId: active.id,
        title: '🐻【おせき班チャンネル】ログに置く#Brownライバーを選択（任意）',
        description:
          '場の#Brownライバー1枚をログに置くと、Lvが1大きい手札の#Brownライバー1枚をヨコで登場させられます。',
        kind: 'pick_from_cards',
        cards: brownField,
        canSkip: true,
        continuation: {
          type: 'sacrifice_field_for_effect',
          label: 'おせき班チャンネル',
          effectKind: 'oseki_ch_end_swap',
        },
      });
    }
  }

  // NJ-BP01-065 卯月コウ / NJ-BP01-081 魔界ノりりむ / NJ-BP01-083 リゼ・ヘルエスタ (自分のターン終了時)
  const endOpp = state.players[opponentOf(active.id)];
  for (const card of [...active.field]) {
    getCardEffect(card.cardId)?.onTurnEnd?.(
      createEffectContext(state),
      active,
      endOpp,
      card,
    );
  }
  for (const card of [...active.field]) {
    if (card.orientation !== 'horizontal') continue;
    if (card.cardId === 'NJ-BP01-065') {
      const ririmus = active.field.filter((c) => {
        const d = getCardDef(c.cardId);
        return (
          c.orientation === 'horizontal' &&
          d.name === '魔界ノりりむ' &&
          d.level <= 1
        );
      });
      if (ririmus.length === 1) {
        addLog(
          state,
          `【卯月コウ】ターン終了時効果！【魔界ノりりむ】をタテにしました！`,
        );
        standCard(state, active.id, ririmus[0]!);
      } else if (ririmus.length > 1) {
        enqueueChoice(state, {
          id: `choice-${state.nextLogId++}`,
          playerId: active.id,
          title: '【卯月コウ】タテにする「魔界ノりりむ」を選択',
          description: '自分のLv1以下の「魔界ノりりむ」1枚をタテにします。',
          kind: 'pick_from_cards',
          cards: ririmus,
          canSkip: false,
          continuation: {
            type: 'pick_field_effect',
            label: '卯月コウ',
            effectKind: 'stand_one',
          },
        });
      }
    } else if (card.cardId === 'NJ-BP01-081') {
      const kous = active.field.filter((c) => {
        const d = getCardDef(c.cardId);
        return (
          c.orientation === 'horizontal' &&
          d.name === '卯月コウ' &&
          d.level <= 1
        );
      });
      if (kous.length === 1) {
        addLog(
          state,
          `【魔界ノりりむ】ターン終了時効果！【卯月コウ】をタテにしました！`,
        );
        standCard(state, active.id, kous[0]!);
      } else if (kous.length > 1) {
        enqueueChoice(state, {
          id: `choice-${state.nextLogId++}`,
          playerId: active.id,
          title: '【魔界ノりりむ】タテにする「卯月コウ」を選択',
          description: '自分のLv1以下の「卯月コウ」1枚をタテにします。',
          kind: 'pick_from_cards',
          cards: kous,
          canSkip: false,
          continuation: {
            type: 'pick_field_effect',
            label: '魔界ノりりむ',
            effectKind: 'stand_one',
          },
        });
      }
    } else if (card.cardId === 'NJ-BP01-083') {
      lookTop3ToSet(state, active, 'リゼ・ヘルエスタ');
    }
  }

  if (!state.pendingChoice && state.winner === null) {
    finishEndTurn(state);
  }
}

function finishEndTurn(state: GameState): void {
  if (state.winner !== null) return;

  for (const pid of ['p1', 'p2'] as const) {
    for (const card of state.players[pid].field) {
      card.powerModifier = 0;
      card.cantColorCallThisTurn = false;
      card.cantAttackThisTurn = false;
      card.cantBlockThisTurn = false;
      card.allColorsThisTurn = false;
    }
  }

  state.activePlayer = opponentOf(state.activePlayer);
  state.turn += 1;
  runStartPhase(state);
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  state: GameState;
}

export function applyAction(
  prevState: GameState,
  action: GameAction,
  rng: Rng = Math.random,
): ActionResult {
  const state = cloneState(prevState);

  if (state.phase === 'gameover') {
    return { ok: false, error: 'ゲームはすでに終了しています。', state: prevState };
  }

  if (action.type === 'CONCEDE') {
    const loser = state.players[action.playerId];
    const winnerId = opponentOf(action.playerId);
    const winner = state.players[winnerId];
    state.winner = winnerId;
    state.winReason = `${loser.name} が降参しました。${winner.name} の勝利！`;
    state.phase = 'gameover';
    addLog(state, state.winReason);
    return { ok: true, state };
  }

  // 汎用選択モーダル待ち中
  if (state.pendingChoice) {
    if (action.type !== 'RESOLVE_CHOICE') {
      return { ok: false, error: 'カードの選択を完了してください。', state: prevState };
    }
    if (action.playerId !== state.pendingChoice.playerId) {
      return { ok: false, error: '選択できるのは対象プレイヤーのみです。', state: prevState };
    }

    const choice = state.pendingChoice;
    state.pendingChoice = null;
    const player = state.players[choice.playerId];
    const cont = choice.continuation;

    const startPutHandToTop = (label: string) => {
      if (player.hand.length === 0) return;
      state.pendingChoice = {
        id: `choice-${state.nextLogId++}`,
        playerId: player.id,
        title: `🃏【${label}】デッキの上に置く手札を1枚選択`,
        description: '自分の手札から1枚を選び、デッキの一番上に置きます。',
        kind: 'pick_from_hand',
        cards: [...player.hand],
        canSkip: false,
        continuation: { type: 'put_hand_to_top', label },
      };
    };

    if (cont.type === 'search_top_to_hand') {
      const pickedId = action.selectedIds[0];
      let remaining = [...choice.cards];

      if (pickedId) {
        if (choice.eligibleIds && !choice.eligibleIds.includes(pickedId)) {
          return { ok: false, error: '選択条件を満たしていないカードです。', state: prevState };
        }
        const picked = remaining.find((c) => c.instanceId === pickedId);
        if (!picked) {
          return { ok: false, error: '選択されたカードが見つかりません。', state: prevState };
        }
        remaining = remaining.filter((c) => c.instanceId !== pickedId);
        player.hand.push(picked);
        if (cont.revealPicked) {
          setReveal(
            state,
            `👁️ ${player.name} が【${cont.label}】で公開し手札に加えたカード`,
            [picked.cardId],
          );
        }
        addLog(
          state,
          `【${cont.label}】【${getCardDef(picked.cardId).name}】を公開し手札に加えました！`,
        );
      } else if (!choice.canSkip) {
        return { ok: false, error: 'カードを1枚選択してください。', state: prevState };
      } else {
        addLog(state, `【${cont.label}】手札に加えるカードを選びませんでした。`);
      }

      if (remaining.length >= 2) {
        state.pendingChoice = {
          id: `choice-${state.nextLogId++}`,
          playerId: player.id,
          title: `📚【${cont.label}】残りの順番を選択`,
          description:
            cont.returnTo === 'top'
              ? 'デッキの上に戻す順番を、1番上になるカードから順にクリックしてください。'
              : 'デッキの下に戻す順番をクリックして決めてください。',
          kind: 'order_cards',
          cards: remaining,
          continuation: {
            type: 'order_to_deck',
            label: cont.label,
            position: cont.returnTo,
            thenPutHandToTop: cont.thenPutHandToTop,
          },
        };
      } else {
        if (remaining.length === 1) {
          if (cont.returnTo === 'top') player.deck.push(remaining[0]!);
          else player.deck.unshift(remaining[0]!);
        }
        if (cont.thenPutHandToTop) {
          startPutHandToTop(cont.label);
        }
      }
      return { ok: true, state };
    }

    if (cont.type === 'order_to_deck') {
      let chosenPos: 'top' | 'bottom' =
        cont.position === 'top' ? 'top' : 'bottom';
      let rawCardIds = action.selectedIds;
      if (
        cont.position === 'top_or_bottom' &&
        (action.selectedIds[0] === 'TOP' || action.selectedIds[0] === 'BOTTOM')
      ) {
        chosenPos = action.selectedIds[0] === 'TOP' ? 'top' : 'bottom';
        rawCardIds = action.selectedIds.slice(1);
      }
      const uniqueIds = Array.from(new Set(rawCardIds));
      if (uniqueIds.length !== choice.cards.length) {
        return { ok: false, error: 'すべてのカードの順番を指定してください。', state: prevState };
      }
      const ordered: CardInstance[] = [];
      for (const id of uniqueIds) {
        const found = choice.cards.find((c) => c.instanceId === id);
        if (!found) {
          return { ok: false, error: '不正なカードIDが含まれています。', state: prevState };
        }
        ordered.push(found);
      }
      if (chosenPos === 'top') {
        // ordered[0] が一番上 (deck の末尾) になるように逆順で push
        for (let i = ordered.length - 1; i >= 0; i--) {
          player.deck.push(ordered[i]!);
        }
        addLog(state, `【${cont.label}】残り ${ordered.length} 枚を好きな順番でデッキの上に置きました。`);
      } else {
        // ordered[0] から順にデッキ下へ
        for (let i = ordered.length - 1; i >= 0; i--) {
          player.deck.unshift(ordered[i]!);
        }
        addLog(state, `【${cont.label}】残り ${ordered.length} 枚を好きな順番でデッキの下に置きました。`);
      }
      if (cont.thenPutHandToTop) {
        startPutHandToTop(cont.label);
      }
      if (cont.thenTriggerOnPlayInstanceId) {
        const summoned = player.field.find(
          (c) => c.instanceId === cont.thenTriggerOnPlayInstanceId,
        );
        if (summoned) {
          const oppPlayer = state.players[opponentOf(player.id)];
          applyLiverOnPlay(
            state,
            player,
            oppPlayer,
            summoned,
            getCardDef(summoned.cardId),
          );
        }
      }
      if (cont.thenSummonLogLizeLv4 && player.field.length < 5) {
        const lizes = player.log.filter((c) => {
          const d = getCardDef(c.cardId);
          return d.type === 'liver' && d.name === 'リゼ・ヘルエスタ' && d.level <= 4;
        });
        if (lizes.length === 1) {
          const picked = lizes[0]!;
          player.log = player.log.filter((c) => c.instanceId !== picked.instanceId);
          const pDef = getCardDef(picked.cardId);
          picked.orientation = 'vertical';
          picked.playedTurn = state.turn;
          player.field.push(picked);
          addLog(
            state,
            `🏟️【${cont.label}】ログから【${pDef.name}】を登場させました！`,
            { kind: 'play', playerId: player.id, cardId: pDef.id },
          );
          applyLiverOnPlay(state, player, state.players[opponentOf(player.id)], picked, pDef);
        } else if (lizes.length > 1) {
          enqueueChoice(state, {
            id: `choice-${state.nextLogId++}`,
            playerId: player.id,
            title: `🏟️【${cont.label}】ログから登場させる「リゼ・ヘルエスタ」を選択`,
            description: '自分のログのLv4以下の「リゼ・ヘルエスタ」のライバー1枚を登場させます。',
            kind: 'pick_from_cards',
            cards: lizes,
            canSkip: false,
            continuation: {
              type: 'optional_zone_pick',
              label: cont.label,
              sourceZone: 'log',
              actionKind: 'summon_vertical',
            },
          });
        }
      }
      advanceChoiceQueue(state);
      return { ok: true, state };
    }

    if (cont.type === 'put_hand_to_top') {
      const pickedId = action.selectedIds[0];
      const card = player.hand.find((c) => c.instanceId === pickedId);
      if (!card) {
        return { ok: false, error: '手札から1枚選択してください。', state: prevState };
      }
      player.hand = player.hand.filter((c) => c.instanceId !== card.instanceId);
      player.deck.push(card);
      addLog(state, `【${cont.label}】手札1枚をデッキの一番上に置きました。`);
      advanceChoiceQueue(state);
      return { ok: true, state };
    }

    if (cont.type === 'discard_hand_for_effect') {
      if (cont.effectKind === 'magic_prep_order3') {
        const uniqueIds = Array.from(new Set(action.selectedIds));
        const pickedCards = player.hand.filter((c) => uniqueIds.includes(c.instanceId));
        if (pickedCards.length === 0) {
          return { ok: false, error: 'デッキに戻す手札を選択してください。', state: prevState };
        }
        const pickedSet = new Set(pickedCards.map((c) => c.instanceId));
        player.hand = player.hand.filter((c) => !pickedSet.has(c.instanceId));
        enqueueChoice(state, {
          id: `choice-${state.nextLogId++}`,
          playerId: player.id,
          title: '🎩【手品の準備】デッキの上か下に置く順番を並び替え',
          description: '選んだ手札を好きな順番に並び替え、デッキの上か下に置きます。',
          kind: 'order_cards',
          cards: pickedCards,
          canSkip: false,
          continuation: {
            type: 'order_to_deck',
            label: '手品の準備',
            position: 'top_or_bottom',
          },
        });
        advanceChoiceQueue(state);
        return { ok: true, state };
      }

      const pickedId = action.selectedIds[0];
      const oppPlayer = state.players[opponentOf(player.id)];
      if (!pickedId) {
        if (cont.effectKind === 'akari_substitute') {
          const akari = player.field.find(
            (c) => c.instanceId === cont.sourceInstanceId,
          );
          if (akari) {
            finishBattleDefeat(state, player.id, akari);
          }
          advanceChoiceQueue(state);
          return { ok: true, state };
        }
        addLog(state, `【${cont.label}】効果を発動しませんでした。`);
        advanceChoiceQueue(state);
        return { ok: true, state };
      }
      if (choice.eligibleIds && !choice.eligibleIds.includes(pickedId)) {
        return { ok: false, error: '選択条件を満たしていないカードです。', state: prevState };
      }
      const card = player.hand.find((c) => c.instanceId === pickedId);
      if (!card) {
        return { ok: false, error: '手札から1枚選択してください。', state: prevState };
      }
      player.hand = player.hand.filter((c) => c.instanceId !== card.instanceId);

      if (cont.effectKind === 'reload_point_stage') {
        if (!player.stage || player.stage.instanceId !== cont.sourceInstanceId) {
          player.hand.push(card);
          advanceChoiceQueue(state);
          return { ok: true, state };
        }
        player.stageUsedThisTurn = true;
        player.stage.underCards.push(card);
        drawCards(state, player.id, 1);
        addLog(
          state,
          `【リロードポイント】手札1枚を下に置き1枚ドロー (${player.stage.underCards.length}/3)。`,
        );
        if (state.winner === null && player.stage.underCards.length >= 3) {
          const under = player.stage.underCards;
          const stg = player.stage;
          player.stage = null;
          resetInstanceForLog(stg);
          player.deck.unshift(stg, ...under);
          drawCards(state, player.id, 1);
          addLog(state, `【リロードポイント】3枚達成！さらに1枚ドロー！`);
        }
        advanceChoiceQueue(state);
        return { ok: true, state };
      }

      resetInstanceForLog(card);
      player.log.push(card);

      if (cont.effectKind === 'taihai_bounce') {
        const droppedLv = getCardDef(card.cardId).level;
        const targets = oppPlayer.field.filter(
          (c) => getCardDef(c.cardId).level === droppedLv,
        );
        if (targets.length > 0) {
          const tSet = new Set(targets.map((t) => t.instanceId));
          oppPlayer.field = oppPlayer.field.filter((c) => !tSet.has(c.instanceId));
          for (const t of targets) {
            resetInstanceForLog(t);
            oppPlayer.hand.push(t);
          }
          addLog(
            state,
            `🎲【大敗】Lv.${droppedLv}の相手ライバー ${targets.length} 枚をすべて手札に戻しました！`,
          );
        } else {
          addLog(state, `🎲【大敗】相手の場にLv.${droppedLv}のライバーはいませんでした。`);
        }
        advanceChoiceQueue(state);
        return { ok: true, state };
      }

      if (cont.effectKind === 'reo_ch_reveal_color') {
        player.channelUsedThisTurn = true;
        addLog(
          state,
          `【皇れおチャンネル】手札の【${getCardDef(card.cardId).name}】をログに置き相手カラーを表にします！`,
        );
        revealOneColorCard(state, oppPlayer.id);
        advanceChoiceQueue(state);
        return { ok: true, state };
      }

      if (cont.effectKind === 'akari_substitute') {
        player.usedOncePerTurnIds.push(cont.sourceInstanceId);
        addLog(
          state,
          `🛡️【獅子堂あかり身代わり】手札の【${getCardDef(card.cardId).name}】をログに置き、場に残りました！`,
        );
        advanceChoiceQueue(state);
        return { ok: true, state };
      }

      if (cont.effectKind === 'fushimi_gaku_discard') {
        const gaku = player.field.find(
          (c) => c.instanceId === cont.sourceInstanceId,
        );
        if (gaku) {
          sendOwnFieldCardToLogByEffect(state, player.id, gaku);
          const kenCands = player.log.filter((c) => {
            const d = getCardDef(c.cardId);
            return d.type === 'liver' && d.level <= 4 && d.name === '剣持刀也';
          });
          if (kenCands.length > 0 && player.field.length < 5) {
            enqueueChoice(state, {
              id: `choice-${state.nextLogId++}`,
              playerId: player.id,
              title: '🦊【伏見ガク】ログから登場させる「剣持刀也」を選択',
              description: 'ログのLv4以下の「剣持刀也」1枚を登場させます。',
              kind: 'pick_from_cards',
              cards: kenCands,
              canSkip: false,
              continuation: {
                type: 'optional_zone_pick',
                label: '伏見ガク',
                sourceZone: 'log',
                actionKind: 'summon_vertical',
              },
            });
          }
        }
        advanceChoiceQueue(state);
        return { ok: true, state };
      }

      const src = player.field.find((c) => c.instanceId === cont.sourceInstanceId);
      if (src) {
        if (cont.effectKind === 'stand_and_boost_2000') {
          src.orientation = 'vertical';
          src.powerModifier += 2000;
          addLog(state, `【${cont.label}】手札1枚をログに置き、タテ＆パワー+2000！`);
        } else if (cont.effectKind === 'stand_only') {
          addLog(state, `【${cont.label}】手札1枚をログに置き、タテに戻りました！`);
          standCard(state, player.id, src);
        } else if (cont.effectKind === 'search_top3_same_tag') {
          const srcDef = getCardDef(src.cardId);
          addLog(state, `【${cont.label}】手札1枚をログに置き、デッキ上3枚を確認します！`);
          searchTop3ToHand(
            state,
            player,
            (d) => hasSharedTag(d, srcDef),
            cont.label,
          );
        }
      }
      advanceChoiceQueue(state);
      return { ok: true, state };
    }

    if (cont.type === 'sacrifice_field_for_effect') {
      const pickedId = action.selectedIds[0];
      if (!pickedId) {
        addLog(state, `【${cont.label}】効果を発動しませんでした。`);
        return { ok: true, state };
      }
      const sac = player.field.find((c) => c.instanceId === pickedId);
      if (!sac) {
        return { ok: false, error: 'フィールドのカードを選択してください。', state: prevState };
      }
      const oppPlayer = state.players[opponentOf(player.id)];
      sendOwnFieldCardToLogByEffect(state, player.id, sac);
      if (cont.effectKind === 'bounce_opp_lv1') {
        const tgt =
          oppPlayer.field.find(
            (c) =>
              c.instanceId === cont.targetInstanceId &&
              getCardDef(c.cardId).level <= 1,
          ) ?? oppPlayer.field.find((c) => getCardDef(c.cardId).level <= 1);
        if (tgt) {
          oppPlayer.field = oppPlayer.field.filter(
            (c) => c.instanceId !== tgt.instanceId,
          );
          resetInstanceForLog(tgt);
          oppPlayer.hand.push(tgt);
          addLog(
            state,
            `【${cont.label}】相手の【${getCardDef(tgt.cardId).name}】を手札に戻しました！`,
          );
        }
      } else if (cont.effectKind === 'kill_opp_lv2_rest') {
        const tgt =
          oppPlayer.field.find(
            (c) =>
              c.instanceId === cont.targetInstanceId &&
              c.orientation === 'horizontal' &&
              getCardDef(c.cardId).level <= 2,
          ) ??
          oppPlayer.field.find(
            (c) =>
              c.orientation === 'horizontal' && getCardDef(c.cardId).level <= 2,
          );
        if (tgt) {
          oppPlayer.field = oppPlayer.field.filter(
            (c) => c.instanceId !== tgt.instanceId,
          );
          resetInstanceForLog(tgt);
          oppPlayer.log.push(tgt);
          addLog(
            state,
            `【${cont.label}】相手の【${getCardDef(tgt.cardId).name}】をログに送りました！`,
          );
        }
      } else if (cont.effectKind === 'oseki_ch_end_swap') {
        const sacLv = getCardDef(sac.cardId).level;
        const handCands = player.hand.filter((c) => {
          const d = getCardDef(c.cardId);
          return d.type === 'liver' && d.level === sacLv + 1 && d.tags.includes('#Brown');
        });
        if (handCands.length > 0 && player.field.length < 5) {
          enqueueChoice(state, {
            id: `choice-${state.nextLogId++}`,
            playerId: player.id,
            title: `🐻【おせき班チャンネル】ヨコで登場させるLv.${sacLv + 1}の#Brownを選択`,
            description: `手札のLv.${sacLv + 1}の#Brownライバー1枚をヨコで登場させられます（スキップ可）。`,
            kind: 'pick_from_cards',
            cards: handCands,
            canSkip: true,
            continuation: {
              type: 'optional_zone_pick',
              label: 'おせき班チャンネル',
              sourceZone: 'hand',
              actionKind: 'summon_horizontal',
            },
          });
        }
      }
      return { ok: true, state };
    }

    if (cont.type === 'optional_zone_pick') {
      const oppPlayer = state.players[opponentOf(player.id)];
      const uniqueIds = Array.from(new Set(action.selectedIds));

      // 複数選択（pick_multiple）対応
      if (choice.kind === 'pick_multiple') {
        const maxSel = choice.maxSelect ?? choice.cards.length;
        const minSel = choice.minSelect ?? (choice.canSkip ? 0 : 1);
        if (uniqueIds.length > maxSel || uniqueIds.length < minSel) {
          return {
            ok: false,
            error: `カードは ${minSel}〜${maxSel} 枚の範囲で選択してください。`,
            state: prevState,
          };
        }
        if (uniqueIds.length === 0) {
          addLog(state, `【${cont.label}】カードを選びませんでした。`);
          advanceChoiceQueue(state);
          return { ok: true, state };
        }
        const pickedCards: CardInstance[] = [];
        for (const id of uniqueIds) {
          if (choice.eligibleIds && !choice.eligibleIds.includes(id)) {
            return { ok: false, error: '選択条件を満たしていないカードです。', state: prevState };
          }
          const found = player.log.find((c) => c.instanceId === id);
          if (!found) {
            return { ok: false, error: '選択されたカードが見つかりません。', state: prevState };
          }
          pickedCards.push(found);
        }
        const pickedSet = new Set(uniqueIds);
        player.log = player.log.filter((c) => !pickedSet.has(c.instanceId));

        if (cont.actionKind === 'return_to_bottom') {
          player.deck.unshift(...pickedCards);
          addLog(
            state,
            `【${cont.label}】ログのカード ${pickedCards.length} 枚をデッキ下に戻しました。`,
          );
        } else if (
          cont.actionKind === 'summon_horizontal' ||
          cont.actionKind === 'summon_vertical'
        ) {
          for (const picked of pickedCards) {
            if (player.field.length >= 5) break;
            const pDef = getCardDef(picked.cardId);
            picked.orientation =
              cont.actionKind === 'summon_vertical' ? 'vertical' : 'horizontal';
            picked.playedTurn = state.turn;
            player.field.push(picked);
            addLog(
              state,
              `【${cont.label}】【${pDef.name}】を${picked.orientation === 'vertical' ? 'タテ' : 'ヨコ'}で登場させました！`,
              { kind: 'play', playerId: player.id, cardId: pDef.id },
            );
            applyLiverOnPlay(state, player, oppPlayer, picked, pDef);
          }
        }
        advanceChoiceQueue(state);
        return { ok: true, state };
      }

      const pickedId = action.selectedIds[0];

      if (!pickedId) {
        if (cont.sourceZone === 'deck') {
          player.deck = shuffle(player.deck, rng);
        }
        if (cont.actionKind === 'tsukiyo_pick_debiru' && player.field.length < 5) {
          const rions = player.log.filter((c) => {
            const d = getCardDef(c.cardId);
            return d.type === 'liver' && d.name === '鷹宮リオン' && d.level <= 4;
          });
          if (rions.length > 0) {
            enqueueChoice(state, {
              id: `choice-${state.nextLogId++}`,
              playerId: player.id,
              title: '🌙【月夜にかかる魔法】登場させる「鷹宮リオン」を選択',
              description: 'ログからLv4以下の「鷹宮リオン」1枚までを登場させられます。',
              kind: 'pick_from_cards',
              cards: rions,
              canSkip: true,
              continuation: {
                type: 'optional_zone_pick',
                label: cont.label,
                sourceZone: 'log',
                actionKind: 'summon_vertical',
              },
            });
          }
        }
        // top3 の場合は全戻し（上か下を選択できる場合は順番・位置選択へ）
        if (cont.sourceZone === 'top3') {
          if (cont.returnRemainingTo === 'top_or_bottom' && choice.cards.length > 0) {
            addLog(state, `【${cont.label}】ライバーを登場させませんでした。`);
            state.pendingChoice = {
              id: `choice-${state.nextLogId++}`,
              playerId: player.id,
              title: `📚【${cont.label}】残りの順番と戻す位置を選択`,
              description:
                '並び替える順番をクリックし、デッキの上か下に置くか選んでください。',
              kind: 'order_cards',
              cards: choice.cards,
              continuation: {
                type: 'order_to_deck',
                label: cont.label,
                position: 'top_or_bottom',
              },
            };
            return { ok: true, state };
          }
          if (cont.returnRemainingTo === 'top') {
            player.deck.push(...choice.cards);
          } else {
            player.deck.unshift(...choice.cards);
          }
        }
        addLog(state, `【${cont.label}】効果を発動しませんでした。`);
        advanceChoiceQueue(state);
        return { ok: true, state };
      }

      if (choice.eligibleIds && !choice.eligibleIds.includes(pickedId)) {
        return { ok: false, error: '選択条件を満たしていないカードです。', state: prevState };
      }

      let picked: CardInstance | undefined;
      if (cont.sourceZone === 'log') {
        picked = player.log.find((c) => c.instanceId === pickedId);
        if (picked) {
          player.log = player.log.filter((c) => c.instanceId !== pickedId);
        }
      } else if (cont.sourceZone === 'deck') {
        picked = player.deck.find((c) => c.instanceId === pickedId);
        if (picked) {
          player.deck = player.deck.filter((c) => c.instanceId !== pickedId);
        }
        player.deck = shuffle(player.deck, rng);
      } else if (cont.sourceZone === 'hand') {
        picked = player.hand.find((c) => c.instanceId === pickedId);
        if (picked) {
          player.hand = player.hand.filter((c) => c.instanceId !== pickedId);
        }
      } else if (cont.sourceZone === 'hand_or_set') {
        if (player.setArea && player.setArea.instanceId === pickedId) {
          picked = player.setArea;
          player.setArea = null;
        } else {
          picked = player.hand.find((c) => c.instanceId === pickedId);
          if (picked) {
            player.hand = player.hand.filter((c) => c.instanceId !== pickedId);
          }
        }
      } else if (cont.sourceZone === 'top3') {
        picked = choice.cards.find((c) => c.instanceId === pickedId);
        const rest = choice.cards.filter((c) => c.instanceId !== pickedId);
        if (cont.actionKind === 'yashiro_pick_hand') {
          if (!picked) {
            return { ok: false, error: '手札に加えるカードを1枚選択してください。', state: prevState };
          }
          player.hand.push(picked);
          addLog(state, `【${cont.label}】デッキ上から1枚を手札に加えました。`);
          if (rest.length >= 2) {
            enqueueChoice(state, {
              id: `choice-${state.nextLogId++}`,
              playerId: player.id,
              title: `【${cont.label}】ログに置くカードを1枚選択`,
              description: '残り2枚から1枚をログに置き、残り1枚をデッキの一番上に置きます。',
              kind: 'pick_from_cards',
              cards: rest,
              canSkip: false,
              continuation: {
                type: 'optional_zone_pick',
                label: cont.label,
                sourceZone: 'top3',
                actionKind: 'yashiro_pick_log',
              },
            });
          } else if (rest.length === 1) {
            resetInstanceForLog(rest[0]!);
            player.log.push(rest[0]!);
            addLog(state, `【${cont.label}】残り1枚をログに置きました。`);
          }
          advanceChoiceQueue(state);
          return { ok: true, state };
        }
        if (cont.actionKind === 'yashiro_pick_log') {
          if (!picked) {
            return { ok: false, error: 'ログに置くカードを1枚選択してください。', state: prevState };
          }
          resetInstanceForLog(picked);
          player.log.push(picked);
          for (const r of rest) {
            player.deck.push(r);
          }
          addLog(
            state,
            `【${cont.label}】【${getCardDef(picked.cardId).name}】をログに置き、残りをデッキの上に置きました。`,
          );
          advanceChoiceQueue(state);
          return { ok: true, state };
        }
        const willSummon =
          picked &&
          (cont.actionKind === 'summon_vertical' ||
            cont.actionKind === 'summon_horizontal') &&
          player.field.length < 5;
        if (
          rest.length >= 2 ||
          (rest.length >= 1 && cont.returnRemainingTo === 'top_or_bottom')
        ) {
          state.pendingChoice = {
            id: `choice-${state.nextLogId++}`,
            playerId: player.id,
            title:
              cont.returnRemainingTo === 'top_or_bottom'
                ? `📚【${cont.label}】残りの順番と戻す位置を選択`
                : `📚【${cont.label}】残りの順番を選択`,
            description:
              cont.returnRemainingTo === 'top_or_bottom'
                ? '並び替える順番をクリックし、デッキの上か下に置くか選んでください。'
                : 'デッキの下に戻す順番をクリックして決めてください。',
            kind: 'order_cards',
            cards: rest,
            continuation: {
              type: 'order_to_deck',
              label: cont.label,
              position: cont.returnRemainingTo ?? 'bottom',
              thenTriggerOnPlayInstanceId: willSummon ? picked!.instanceId : undefined,
            },
          };
        } else if (rest.length === 1) {
          if (cont.returnRemainingTo === 'top') player.deck.push(rest[0]!);
          else player.deck.unshift(rest[0]!);
        }
      }

      if (!picked) {
        return { ok: false, error: '選択されたカードが見つかりません。', state: prevState };
      }

      const pDef = getCardDef(picked.cardId);
      if (cont.actionKind === 'tsukiyo_pick_debiru') {
        if (player.field.length < 5) {
          picked.orientation = 'vertical';
          picked.playedTurn = state.turn;
          player.field.push(picked);
          addLog(
            state,
            `🌙【${cont.label}】ログから【${pDef.name}】が登場！`,
            { kind: 'play', playerId: player.id, cardId: pDef.id },
          );
          applyLiverOnPlay(state, player, oppPlayer, picked, pDef);
        }
        const remLv = 4 - pDef.level;
        if (player.field.length < 5 && remLv >= 0) {
          const rions = player.log.filter((c) => {
            const d = getCardDef(c.cardId);
            return d.type === 'liver' && d.name === '鷹宮リオン' && d.level <= remLv;
          });
          if (rions.length > 0) {
            enqueueChoice(state, {
              id: `choice-${state.nextLogId++}`,
              playerId: player.id,
              title: `🌙【${cont.label}】登場させる「鷹宮リオン」(Lv${remLv}以下) を選択`,
              description: `合計Lv4以下になるよう、ログからLv${remLv}以下の「鷹宮リオン」1枚までを登場させられます。`,
              kind: 'pick_from_cards',
              cards: rions,
              canSkip: true,
              continuation: {
                type: 'optional_zone_pick',
                label: cont.label,
                sourceZone: 'log',
                actionKind: 'summon_vertical',
              },
            });
          }
        }
      } else if (
        cont.actionKind === 'summon_vertical' ||
        cont.actionKind === 'summon_horizontal'
      ) {
        if (player.field.length < 5) {
          picked.orientation =
            cont.actionKind === 'summon_vertical' ? 'vertical' : 'horizontal';
          picked.playedTurn = state.turn;
          player.field.push(picked);
          addLog(
            state,
            `【${cont.label}】【${pDef.name}】を${picked.orientation === 'vertical' ? 'タテ' : 'ヨコ'}で登場させました！`,
            { kind: 'play', playerId: player.id, cardId: pDef.id },
          );
          if (!state.pendingChoice) {
            applyLiverOnPlay(state, player, oppPlayer, picked, pDef);
          }
        }
      } else if (cont.actionKind === 'cast_event_to_bottom') {
        player.deck.unshift(picked);
        addLog(
          state,
          `【${cont.label}】【${pDef.name}】を発動してデッキ下へ！`,
          { kind: 'play', playerId: player.id, cardId: pDef.id },
        );
        applyEventEffect(state, player, oppPlayer, pDef);
      } else if (cont.actionKind === 'return_event_to_bottom_draw1') {
        player.deck.unshift(picked);
        drawCards(state, player.id, 1);
        addLog(
          state,
          `【${cont.label}】【${pDef.name}】をデッキ下に戻し1枚ドロー！`,
        );
      } else if (cont.actionKind === 'return_to_bottom') {
        player.deck.unshift(picked);
        addLog(
          state,
          `【${cont.label}】【${pDef.name}】をデッキ下に戻しました。`,
        );
      } else if (cont.actionKind === 'put_to_set') {
        placeCardInSetArea(state, player, picked);
      }
      advanceChoiceQueue(state);
      return { ok: true, state };
    }

    if (cont.type === 'confirm_optional') {
      const agreed = action.selectedIds[0] === 'YES';
      if (!agreed) {
        if (cont.effectKind === 'princess_majesty') {
          addLog(state, `【${cont.label}】セットエリアのライバーは登場させませんでした。`);
          revealOneColorCard(state, player.id);
        } else {
          addLog(state, `【${cont.label}】発動しませんでした。`);
        }
        advanceChoiceQueue(state);
        return { ok: true, state };
      }
      if (cont.effectKind === 'tokui_lv2_swap') {
        const caller = player.field.find(
          (c) => c.instanceId === cont.sourceInstanceId,
        );
        if (caller && player.deck.length > 0) {
          player.field = player.field.filter(
            (c) => c.instanceId !== caller.instanceId,
          );
          resetInstanceForLog(caller);
          player.hand.push(caller);
          const top3: CardInstance[] = [];
          for (let i = 0; i < 3; i++) {
            const c = player.deck.pop();
            if (c) top3.push(c);
          }
          const eligibleIds = top3
            .filter((c) => {
              const d = getCardDef(c.cardId);
              return d.type === 'liver' && d.level <= 4 && d.tags.includes('#特異性');
            })
            .map((c) => c.instanceId);
          addLog(state, `【${cont.label}】手札に戻り、デッキ上3枚を確認！`);
          state.pendingChoice = {
            id: `choice-${state.nextLogId++}`,
            playerId: player.id,
            title: `🔄【${cont.label}】ヨコで登場させるLv4以下の#特異性ライバーを選択`,
            description: 'デッキ上3枚から1枚までをヨコで登場させ、残りを好きな順番でデッキの下に置きます。',
            kind: 'pick_from_cards',
            cards: top3,
            eligibleIds,
            canSkip: true,
            continuation: {
              type: 'optional_zone_pick',
              label: cont.label,
              sourceZone: 'top3',
              actionKind: 'summon_horizontal',
              returnRemainingTo: 'bottom',
            },
          };
        }
      } else if (cont.effectKind === 'encore_stage') {
        if (player.stage?.cardId === 'NJ-SD04-016' && player.field.length < 5) {
          const cands = player.log.filter((c) => {
            const d = getCardDef(c.cardId);
            return (
              d.type === 'liver' &&
              d.level <= 3 &&
              d.tags.includes('#エンカウンター')
            );
          });
          if (cands.length > 0) {
            const stg = player.stage;
            player.stage = null;
            resetInstanceForLog(stg);
            player.log.push(stg);
            state.pendingChoice = {
              id: `choice-${state.nextLogId++}`,
              playerId: player.id,
              title: '🏟️【アンコールステージ】ログから登場させるライバーを選択',
              description: 'Lv3以下の#エンカウンターを持つライバー1枚を登場させます。',
              kind: 'pick_from_cards',
              cards: cands,
              canSkip: false,
              continuation: {
                type: 'optional_zone_pick',
                label: 'アンコールステージ',
                sourceZone: 'log',
                actionKind: 'summon_vertical',
              },
            };
          }
        }
      } else if (cont.effectKind === 'fushimi_gaku_revive') {
        const gaku = player.field.find(
          (c) => c.instanceId === cont.sourceInstanceId,
        );
        const hasKen = player.log.some((c) => {
          const d = getCardDef(c.cardId);
          return d.type === 'liver' && d.level <= 4 && d.name === '剣持刀也';
        });
        if (gaku && hasKen && player.hand.length > 0) {
          enqueueChoice(state, {
            id: `choice-${state.nextLogId++}`,
            playerId: player.id,
            title: '🦊【伏見ガク】ログに置く手札を1枚選択',
            description:
              '手札から1枚を選びログに置くと、伏見ガクもログに置き、ログから「剣持刀也」を登場させます。',
            kind: 'pick_from_hand',
            cards: [...player.hand],
            canSkip: true,
            continuation: {
              type: 'discard_hand_for_effect',
              label: '伏見ガク',
              effectKind: 'fushimi_gaku_discard',
              sourceInstanceId: gaku.instanceId,
            },
          });
        }
      } else if (cont.effectKind === 'hayase_cc_stand') {
        const hayase = player.field.find(
          (c) => c.instanceId === cont.sourceInstanceId,
        );
        if (hayase) {
          const hayaseDef = getCardDef(hayase.cardId);
          sendOwnFieldCardToLogByEffect(state, player.id, hayase);
          const standCands = player.field.filter((c) => {
            const d = getCardDef(c.cardId);
            return (
              c.orientation === 'horizontal' &&
              d.level <= 5 &&
              hasSharedTag(hayaseDef, d)
            );
          });
          if (standCands.length === 1) {
            addLog(
              state,
              `🏃【早瀬走】ログに置き、【${getCardDef(standCands[0]!.cardId).name}】をタテにしました！`,
            );
            standCard(state, player.id, standCands[0]!);
          } else if (standCands.length > 1) {
            enqueueChoice(state, {
              id: `choice-${state.nextLogId++}`,
              playerId: player.id,
              title: '🏃【早瀬走】タテにする味方ライバーを選択',
              description: '同じ#を持つ自分のLv5以下のライバー1枚をタテにします。',
              kind: 'pick_from_cards',
              cards: standCands,
              canSkip: false,
              continuation: {
                type: 'pick_field_effect',
                label: '早瀬走',
                effectKind: 'stand_one',
              },
            });
          }
        }
      } else if (cont.effectKind === 'hayase_stand_summon') {
        const hayase = player.field.find(
          (c) => c.instanceId === cont.sourceInstanceId,
        );
        if (hayase) {
          const hayaseDef = getCardDef(hayase.cardId);
          sendOwnFieldCardToLogByEffect(state, player.id, hayase);
          drawCards(state, player.id, 1);
          addLog(state, `🏃【早瀬走】ログに置き1枚ドロー！`);
          if (state.winner === null && player.field.length < 5) {
            const handCands = player.hand.filter((c) => {
              const d = getCardDef(c.cardId);
              return (
                d.type === 'liver' &&
                d.level <= 5 &&
                hasSharedTag(hayaseDef, d)
              );
            });
            if (handCands.length > 0) {
              enqueueChoice(state, {
                id: `choice-${state.nextLogId++}`,
                playerId: player.id,
                title: '🏃【早瀬走】手札から登場させるライバーを選択（任意）',
                description:
                  '同じ#を持つ手札のLv5以下のライバー1枚までを登場させられます。',
                kind: 'pick_from_hand',
                cards: handCands,
                canSkip: true,
                continuation: {
                  type: 'optional_zone_pick',
                  label: '早瀬走',
                  sourceZone: 'hand',
                  actionKind: 'summon_vertical',
                },
              });
            }
          }
        }
      } else if (cont.effectKind === 'princess_majesty') {
        if (player.setArea && player.field.length < 5) {
          const sDef = getCardDef(player.setArea.cardId);
          if (
            sDef.type === 'liver' &&
            sDef.level <= 5 &&
            sDef.tags.includes('#カーニバル')
          ) {
            const summoned = player.setArea;
            player.setArea = null;
            summoned.orientation = 'vertical';
            summoned.playedTurn = state.turn;
            player.field.push(summoned);
            addLog(
              state,
              `👑【皇女の威光】セットエリアから【${sDef.name}】を登場させました！`,
              { kind: 'play', playerId: player.id, cardId: sDef.id },
            );
            applyLiverOnPlay(
              state,
              player,
              state.players[opponentOf(player.id)],
              summoned,
              sDef,
            );
          }
        }
        if (state.winner === null) {
          revealOneColorCard(state, player.id);
        }
      }
      advanceChoiceQueue(state);
      return { ok: true, state };
    }

    if (cont.type === 'pick_field_effect') {
      const pickedId = action.selectedIds[0];
      if (!pickedId) {
        if (cont.effectKind === 'kagami_ch_end_stand') {
          addLog(state, `【${cont.label}】効果を発動しませんでした。`);
          advanceChoiceQueue(state);
          return { ok: true, state };
        }
        if (choice.canSkip) {
          addLog(state, `【${cont.label}】効果を発動しませんでした。`);
          advanceChoiceQueue(state);
          return { ok: true, state };
        }
        return { ok: false, error: '対象のライバーを1枚選択してください。', state: prevState };
      }
      const target = player.field.find((c) => c.instanceId === pickedId);
      if (!target) {
        return { ok: false, error: '対象のライバーを1枚選択してください。', state: prevState };
      }
      if (cont.effectKind === 'stand_one') {
        addLog(
          state,
          `【${cont.label}】【${getCardDef(target.cardId).name}】をタテにしました！`,
        );
        standCard(state, player.id, target);
      } else if (cont.effectKind === 'grant_all_colors') {
        target.allColorsThisTurn = true;
        addLog(
          state,
          `🌈【${cont.label}】【${getCardDef(target.cardId).name}】はこのターンすべての色を得ました！`,
        );
      } else if (cont.effectKind === 'boost_other_on_play') {
        const tDef = getCardDef(target.cardId);
        const bonus = (tDef.power ?? 0) >= 7000 ? 5000 : 3000;
        target.powerModifier += bonus;
        addLog(state, `【登場時】【${tDef.name}】のパワー +${bonus}！`);
      } else if (cont.effectKind === 'boost_5000') {
        target.powerModifier += 5000;
        addLog(
          state,
          `【${cont.label}】【${getCardDef(target.cardId).name}】のパワー +5000！`,
        );
      } else if (cont.effectKind === 'kenmochi_ch_pick_helper') {
        const kenmochis = player.field.filter(
          (c) => getCardDef(c.cardId).name === '剣持刀也',
        );
        if (kenmochis.length === 1) {
          const kenmochi = kenmochis[0]!;
          player.channelUsedThisTurn = true;
          target.orientation = 'horizontal';
          const addP = getEffectivePower(player, target, false);
          kenmochi.powerModifier += addP;
          const selfHidden = player.colorLine.find((c) => !c.faceUp);
          if (selfHidden) selfHidden.faceUp = true;
          addLog(
            state,
            `【剣持刀也チャンネル】${getCardDef(target.cardId).name} をヨコにし、【剣持刀也】のパワー +${addP}！`,
          );
        } else if (kenmochis.length >= 2) {
          enqueueChoice(state, {
            id: `choice-${state.nextLogId++}`,
            playerId: player.id,
            title: '📺【剣持刀也チャンネル】パワーを加算する「剣持刀也」を選択',
            description: 'パワーを加算する自分の「剣持刀也」1枚を選んでください。',
            kind: 'pick_from_cards',
            cards: kenmochis,
            canSkip: false,
            continuation: {
              type: 'pick_field_effect',
              label: '剣持刀也チャンネル',
              effectKind: 'kenmochi_ch_pick_target',
              helperInstanceId: target.instanceId,
            },
          });
        }
      } else if (cont.effectKind === 'kenmochi_ch_pick_target') {
        const helper = player.field.find(
          (c) => c.instanceId === cont.helperInstanceId,
        );
        if (helper) {
          player.channelUsedThisTurn = true;
          helper.orientation = 'horizontal';
          const addP = getEffectivePower(player, helper, false);
          target.powerModifier += addP;
          const selfHidden = player.colorLine.find((c) => !c.faceUp);
          if (selfHidden) selfHidden.faceUp = true;
          addLog(
            state,
            `【剣持刀也チャンネル】${getCardDef(helper.cardId).name} をヨコにし、【剣持刀也】のパワー +${addP}！`,
          );
        }
      } else if (cont.effectKind === 'kagami_ch_end_stand') {
        const faceDownSelf = player.colorLine.find((c) => !c.faceUp);
        if (faceDownSelf) {
          faceDownSelf.faceUp = true;
          addLog(
            state,
            `【加賀美ハヤトチャンネル】ターン終了時効果！自分の【${COLOR_LABELS[faceDownSelf.color]}】を表にし、【${getCardDef(target.cardId).name}】をタテにしました！`,
          );
          standCard(state, player.id, target);
        }
        advanceChoiceQueue(state);
        return { ok: true, state };
      }
      advanceChoiceQueue(state);
      return { ok: true, state };
    }

    if (cont.type === 'declarative_pick') {
      const oppPlayer = state.players[opponentOf(player.id)];
      const uniqueIds = Array.from(new Set(action.selectedIds));
      if (choice.kind === 'pick_multiple') {
        const maxSel = choice.maxSelect ?? choice.cards.length;
        const minSel = choice.minSelect ?? (choice.canSkip ? 0 : 1);
        if (uniqueIds.length > maxSel || uniqueIds.length < minSel) {
          return {
            ok: false,
            error: `対象は ${minSel}〜${maxSel} 枚の範囲で選択してください。`,
            state: prevState,
          };
        }
      } else if (uniqueIds.length === 0 && !choice.canSkip) {
        return {
          ok: false,
          error: '対象を1枚選択してください。',
          state: prevState,
        };
      }
      resolveDeclarativePick(
        createEffectContext(state),
        player,
        oppPlayer,
        uniqueIds,
        cont,
      );
      advanceChoiceQueue(state);
      return { ok: true, state };
    }

    if (cont.type === 'pick_opp_field_effect') {
      const oppPlayer = state.players[opponentOf(player.id)];
      const isOppActive = state.activePlayer !== oppPlayer.id;
      const uniqueIds = Array.from(new Set(action.selectedIds));

      if (choice.kind === 'pick_multiple') {
        const maxSel = choice.maxSelect ?? choice.cards.length;
        const minSel = choice.minSelect ?? (choice.canSkip ? 0 : 1);
        if (uniqueIds.length > maxSel || uniqueIds.length < minSel) {
          return {
            ok: false,
            error: `相手ライバーは ${minSel}〜${maxSel} 枚の範囲で選択してください。`,
            state: prevState,
          };
        }
        if (uniqueIds.length === 0) {
          addLog(state, `【${cont.label}】対象を選びませんでした。`);
          advanceChoiceQueue(state);
          return { ok: true, state };
        }
        const victims = oppPlayer.field.filter((c) => uniqueIds.includes(c.instanceId));
        if (cont.effectKind === 'send_to_log') {
          const vSet = new Set(victims.map((v) => v.instanceId));
          oppPlayer.field = oppPlayer.field.filter((c) => !vSet.has(c.instanceId));
          for (const v of victims) {
            resetInstanceForLog(v);
            oppPlayer.log.push(v);
          }
          addLog(
            state,
            `💥【${cont.label}】相手のライバー ${victims.length} 枚をログに送りました！`,
          );
        }
        advanceChoiceQueue(state);
        return { ok: true, state };
      }

      const pickedId = action.selectedIds[0];
      if (!pickedId) {
        if (choice.canSkip) {
          addLog(state, `【${cont.label}】対象を選びませんでした。`);
          advanceChoiceQueue(state);
          return { ok: true, state };
        }
        return { ok: false, error: '相手のライバーを1枚選択してください。', state: prevState };
      }
      const target = oppPlayer.field.find((c) => c.instanceId === pickedId);
      if (!target) {
        return { ok: false, error: '相手のライバーを1枚選択してください。', state: prevState };
      }
      const tName = getCardDef(target.cardId).name;

      switch (cont.effectKind) {
        case 'cant_color_call':
          target.cantColorCallThisTurn = true;
          addLog(
            state,
            `【${cont.label}】${oppPlayer.name} の【${tName}】はこのターン中カラーコール不可！`,
          );
          break;
        case 'cant_attack_and_cc':
          target.cantAttackThisTurn = true;
          target.cantColorCallThisTurn = true;
          addLog(
            state,
            `⚡【${cont.label}】${oppPlayer.name} の【${tName}】はこのターン中攻撃・カラーコール不可！`,
          );
          break;
        case 'send_to_log':
          oppPlayer.field = oppPlayer.field.filter(
            (c) => c.instanceId !== target.instanceId,
          );
          resetInstanceForLog(target);
          oppPlayer.log.push(target);
          addLog(state, `【${cont.label}】相手の【${tName}】をログに送りました！`);
          break;
        case 'cant_stand':
          target.cantStandNextTurn = true;
          addLog(state, `❄️【${cont.label}】相手の【${tName}】は次ターンタテ不可！`);
          break;
        case 'rest':
          target.orientation = 'horizontal';
          addLog(state, `【${cont.label}】相手の【${tName}】をヨコにしました！`);
          break;
        case 'rest_and_cant_stand':
          target.orientation = 'horizontal';
          target.cantStandNextTurn = true;
          addLog(
            state,
            `😈【${cont.label}】相手の【${tName}】をヨコにし、次ターンタテ不可にしました！`,
          );
          break;
        case 'cant_block':
          target.cantBlockThisTurn = true;
          addLog(
            state,
            `【${cont.label}】相手の【${tName}】はこのターン中ブロッカー不可！`,
          );
          break;
        case 'power_down_3000':
          target.powerModifier -= 3000;
          addLog(state, `【${cont.label}】相手の【${tName}】パワー -3000！`);
          break;
        case 'power_down_4000':
          target.powerModifier -= 4000;
          addLog(state, `【${cont.label}】相手の【${tName}】パワー -4000！`);
          break;
        case 'power_down_10000_kill': {
          target.powerModifier -= 10000;
          const p = getEffectivePower(oppPlayer, target, isOppActive);
          addLog(state, `【${cont.label}】相手の【${tName}】パワー -10000 (現在P${p})！`);
          if (p <= 0) {
            oppPlayer.field = oppPlayer.field.filter(
              (c) => c.instanceId !== target.instanceId,
            );
            resetInstanceForLog(target);
            oppPlayer.log.push(target);
            addLog(state, `パワー0以下になったためログに送りました！`);
          }
          break;
        }
        case 'send_to_set':
          oppPlayer.field = oppPlayer.field.filter(
            (c) => c.instanceId !== target.instanceId,
          );
          resetInstanceForLog(target);
          if (oppPlayer.setArea) {
            oppPlayer.log.push(target);
            addLog(
              state,
              `【${cont.label}】相手のセットエリアが埋まっているため【${tName}】をログに送りました！`,
            );
          } else {
            oppPlayer.setArea = target;
            addLog(state, `【${cont.label}】相手の【${tName}】をセットエリアに送りました！`);
          }
          break;
        case 'bounce_to_hand':
          oppPlayer.field = oppPlayer.field.filter(
            (c) => c.instanceId !== target.instanceId,
          );
          resetInstanceForLog(target);
          oppPlayer.hand.push(target);
          addLog(state, `【${cont.label}】相手の【${tName}】を手札に戻しました！`);
          break;
        case 'kowai_hanashi':
          target.powerModifier -= 2000;
          target.cantAttackThisTurn = true;
          target.cantColorCallThisTurn = true;
          target.cantBlockThisTurn = true;
          addLog(
            state,
            `👻【${cont.label}】相手の【${tName}】パワー-2000＆行動・ブロック封じ！`,
          );
          break;
      }

      if (cont.thenSummonExAlbio && player.field.length < 5) {
        const cands = player.log.filter((c) => {
          const d = getCardDef(c.cardId);
          return d.type === 'liver' && d.level <= 2 && d.name === 'エクス・アルビオ';
        });
        if (cands.length > 0) {
          enqueueChoice(state, {
            id: `choice-${state.nextLogId++}`,
            playerId: player.id,
            title: '【英雄の一撃】ログの「エクス・アルビオ」を登場させてもよい',
            description: '登場させるカードを選ぶか、スキップできます。',
            kind: 'pick_from_cards',
            cards: cands,
            canSkip: true,
            continuation: {
              type: 'optional_zone_pick',
              label: '英雄の一撃',
              sourceZone: 'log',
              actionKind: 'summon_vertical',
            },
          });
        }
      }

      if (cont.thenReturnLogLv2) {
        const logCands = player.log.filter((c) => {
          const d = getCardDef(c.cardId);
          return d.type === 'liver' && d.level <= 2;
        });
        if (logCands.length > 0) {
          enqueueChoice(state, {
            id: `choice-${state.nextLogId++}`,
            playerId: player.id,
            title: '【葛葉】デッキ下に戻すLv2以下ライバーを2枚まで選択',
            description:
              'ログのLv2以下のライバーを2枚まで選んでデッキの下に戻せます。',
            kind: 'pick_multiple',
            cards: logCands,
            maxSelect: Math.min(2, logCands.length),
            minSelect: 0,
            canSkip: true,
            continuation: {
              type: 'optional_zone_pick',
              label: '葛葉',
              sourceZone: 'log',
              actionKind: 'return_to_bottom',
            },
          });
        }
      }

      advanceChoiceQueue(state);
      return { ok: true, state };
    }

    advanceChoiceQueue(state);
    return { ok: true, state };
  }

  if (state.pendingBlock) {
    if (action.type !== 'RESPOND_BLOCK') {
      return { ok: false, error: '相手のブロッカー選択を待っています。', state: prevState };
    }
    if (action.playerId !== state.pendingBlock.defenderPlayerId) {
      return { ok: false, error: 'ブロッカーを選択できるのは防御側プレイヤーのみです。', state: prevState };
    }

    const pb = state.pendingBlock;
    state.pendingBlock = null;
    const atkPlayer = state.players[pb.attackerPlayerId];
    const defPlayer = state.players[pb.defenderPlayerId];
    const attacker = atkPlayer.field.find(
      (c) => c.instanceId === pb.attackerInstanceId,
    );

    if (!attacker) return { ok: true, state };

    // 統一「中止」割り込みパイプライン（カラーコール中止・バトル/攻撃中止を1本化）
    if (action.cancelWithCardId) {
      const targetCard =
        pb.kind === 'attack' && pb.targetInstanceId
          ? defPlayer.field.find((c) => c.instanceId === pb.targetInstanceId)
          : undefined;
      const cancelOpts = getCancelDefenseOptions(
        defPlayer,
        atkPlayer,
        pb.kind,
        targetCard,
      );
      const chosen = cancelOpts.find(
        (o) => o.card.instanceId === action.cancelWithCardId,
      );
      if (!chosen) {
        return {
          ok: false,
          error:
            pb.kind === 'color_call'
              ? 'このカードではカラーコールを中止できません。'
              : 'このカードではバトルを中止できません。',
          state: prevState,
        };
      }
      executeCancelDefenseOption(createEffectContext(state), defPlayer, chosen);
      return { ok: true, state };
    }

    if (action.blockerInstanceId) {
      const blocker = defPlayer.field.find(
        (c) => c.instanceId === action.blockerInstanceId,
      );
      if (
        !blocker ||
        blocker.orientation !== 'vertical' ||
        blocker.cantBlockThisTurn ||
        !getCardDef(blocker.cardId).hasBlocker
      ) {
        return { ok: false, error: '有効なタテ向きブロッカーを選択してください。', state: prevState };
      }
      blocker.orientation = 'horizontal';
      addLog(
        state,
        `🛡️【ブロッカー発動】${defPlayer.name} の【${getCardDef(blocker.cardId).name}】がブロック！`,
        { kind: 'action', playerId: defPlayer.id, cardId: blocker.cardId },
      );
      resolveBattle(state, pb.attackerPlayerId, attacker, pb.defenderPlayerId, blocker);
      return { ok: true, state };
    }

    if (pb.kind === 'attack' && pb.targetInstanceId) {
      const target = defPlayer.field.find(
        (c) => c.instanceId === pb.targetInstanceId,
      );
      if (target) {
        resolveBattle(state, pb.attackerPlayerId, attacker, pb.defenderPlayerId, target);
      }
    } else if (pb.kind === 'color_call' && pb.targetColorCardId) {
      resolveColorCall(state, pb.attackerPlayerId, attacker, pb.targetColorCardId, false);
    }

    return { ok: true, state };
  }

  if (action.type === 'MULLIGAN') {
    if (state.phase !== 'mulligan') {
      return { ok: false, error: '現在はマリガンフェイズではありません。', state: prevState };
    }
    const player = state.players[action.playerId];
    if (player.mulliganDone) {
      return { ok: false, error: 'すでにマリガンを完了しています。', state: prevState };
    }

    if (action.redraw) {
      const count = player.hand.length;
      player.deck.push(...player.hand);
      player.hand = [];
      player.deck = shuffle(player.deck, rng);
      for (let i = 0; i < count; i++) {
        const c = player.deck.pop();
        if (c) player.hand.push(c);
      }
      addLog(state, `${player.name} は手札を引き直しました (${count}枚)。`);
    } else {
      addLog(state, `${player.name} は手札をキープしました。`);
    }

    player.mulliganDone = true;

    if (state.players.p1.mulliganDone && state.players.p2.mulliganDone) {
      runStartPhase(state);
    }

    return { ok: true, state };
  }

  if (action.playerId !== state.activePlayer) {
    return { ok: false, error: '現在は相手のターンです。', state: prevState };
  }

  const me = state.players[state.activePlayer];
  const oppId = opponentOf(state.activePlayer);
  const opp = state.players[oppId];

  switch (action.type) {
    case 'ACTIVATE_CHANNEL': {
      if (state.phase !== 'main') {
        return { ok: false, error: 'チャンネルの起動メイン効果はメインフェイズのみ使えます。', state: prevState };
      }
      if (me.channelUsedThisTurn) {
        return { ok: false, error: 'チャンネル効果は1ターンに1回までです。', state: prevState };
      }
      const handler = getCardEffect(me.channel.id)?.onActivateChannel;
      if (!handler) {
        return { ok: false, error: 'このチャンネルには起動メイン効果がありません。', state: prevState };
      }
      const err = handler(
        createEffectContext(state),
        me,
        opp,
        action.targetInstanceId,
      );
      if (err) return { ok: false, error: err, state: prevState };
      return { ok: true, state };
    }

    case 'ACTIVATE_STAGE': {
      if (state.phase !== 'main') {
        return { ok: false, error: 'ステージの起動効果はメインフェイズのみ使えます。', state: prevState };
      }
      if (!me.stage) {
        return { ok: false, error: 'ステージが設置されていません。', state: prevState };
      }
      if (me.stageUsedThisTurn) {
        return { ok: false, error: 'ステージの起動効果は1ターンに1回までです。', state: prevState };
      }
      const handler = getCardEffect(me.stage.cardId)?.onActivateStage;
      if (!handler) {
        return { ok: false, error: 'このステージには起動メイン効果がありません。', state: prevState };
      }
      const err = handler(
        createEffectContext(state),
        me,
        opp,
        action.targetInstanceId,
        action.costHandId,
      );
      if (err) return { ok: false, error: err, state: prevState };
      return { ok: true, state };
    }

    case 'ACTIVATE_LIVER': {
      if (state.phase !== 'main') {
        return { ok: false, error: 'ライバーの起動メイン効果はメインフェイズのみ使えます。', state: prevState };
      }
      const liver = me.field.find((c) => c.instanceId === action.instanceId);
      if (!liver) {
        return { ok: false, error: '対象のライバーが見つかりません。', state: prevState };
      }
      if (me.usedOncePerTurnIds.includes(liver.instanceId)) {
        return { ok: false, error: 'このライバーの効果はすでにこのターン使用済みです。', state: prevState };
      }
      const handler = getCardEffect(liver.cardId)?.onActivateLiver;
      if (!handler) {
        return { ok: false, error: 'このライバーには起動メイン効果がありません。', state: prevState };
      }
      const err = handler(
        createEffectContext(state),
        me,
        opp,
        liver,
        action.targetInstanceId,
      );
      if (err) return { ok: false, error: err, state: prevState };
      return { ok: true, state };
    }

    case 'PLAY_CARD': {
      if (state.phase !== 'main') {
        return { ok: false, error: 'カードのプレイはメインフェイズのみ可能です。', state: prevState };
      }

      let card: CardInstance | undefined;
      if (action.fromSet) {
        if (me.setArea && me.setArea.instanceId === action.cardInstanceId) {
          card = me.setArea;
        }
      } else {
        card = me.hand.find((c) => c.instanceId === action.cardInstanceId);
      }

      if (!card) {
        return { ok: false, error: '指定されたカードが見つかりません。', state: prevState };
      }

      const def = getCardDef(card.cardId);

      // 限定条件チェック
      const limitErr = checkLimitedCondition(def, me.channel);
      if (limitErr) {
        return { ok: false, error: limitErr, state: prevState };
      }

      const uniqueCostIds = Array.from(new Set(action.costCardIds));
      if (uniqueCostIds.includes(card.instanceId)) {
        return {
          ok: false,
          error: 'プレイするカード自身をコストにはできません。',
          state: prevState,
        };
      }

      // コスト価値計算（NJ-BP01-041 椎名唯華 Lv1: 同じ#のイベント発動時、フィールドの自身は2枚分コスト）
      let costValue = 0;
      let fieldCostCount = 0;
      for (const cid of uniqueCostIds) {
        const inHand = me.hand.some((c) => c.instanceId === cid);
        const fCard = me.field.find((c) => c.instanceId === cid);
        if (!inHand && !fCard) {
          return {
            ok: false,
            error: 'コストに指定されたカードが手札またはフィールドにありません。',
            state: prevState,
          };
        }
        if (fCard) {
          fieldCostCount++;
          costValue += getFieldCardCostValue(def, getCardDef(fCard.cardId));
        } else {
          costValue += 1;
        }
      }

      if (costValue < def.level || (costValue > def.level && costValue - 1 >= def.level)) {
        return {
          ok: false,
          error: `コストとして合計 ${def.level} 枚分（現在 ${costValue}）を選択してください。`,
          state: prevState,
        };
      }

      if (def.type === 'liver' && me.field.length - fieldCostCount >= 5) {
        return {
          ok: false,
          error: 'フィールドは最大5枚までです（場のカードをコストにすれば入れ替え可能です）。',
          state: prevState,
        };
      }

      if (action.fromSet) {
        me.setArea = null;
      } else {
        me.hand = me.hand.filter((c) => c.instanceId !== card!.instanceId);
      }

      const costIdSet = new Set(uniqueCostIds);
      const paidHand = me.hand.filter((c) => costIdSet.has(c.instanceId));
      const paidField = me.field.filter((c) => costIdSet.has(c.instanceId));
      const paidCards = [...paidHand, ...paidField];
      const costCardIds = paidCards.map((c) => c.cardId);
      const fromSetLabel = action.fromSet ? 'セットエリアから' : '';
      const costSuffix =
        paidCards.length > 0
          ? `（コスト: ${paidCards.map((c) => getCardDef(c.cardId).name).join('・')}）`
          : '';
      me.hand = me.hand.filter((c) => !costIdSet.has(c.instanceId));
      me.field = me.field.filter((c) => !costIdSet.has(c.instanceId));
      for (const paid of paidCards) {
        resetInstanceForLog(paid);
        me.log.push(paid);
      }

      const playLogMeta: Omit<GameLogEntry, 'id' | 'turn' | 'message'> = {
        kind: 'play',
        playerId: me.id,
        cardId: def.id,
        ...(costCardIds.length > 0 ? { costCardIds } : {}),
      };

      if (def.type === 'liver') {
        card.orientation = 'vertical';
        card.powerModifier = 0;
        card.playedTurn = state.turn;
        card.cantStandNextTurn = false;
        card.cantColorCallThisTurn = false;
        card.cantAttackThisTurn = false;
        card.cantBlockThisTurn = false;
        card.allColorsThisTurn = false;
        me.field.push(card);
        addLog(
          state,
          `${me.name} が${fromSetLabel}【${def.name}】(Lv${def.level} / P${def.power ?? 0}) を登場！${costSuffix}`,
          playLogMeta,
        );
        applyLiverOnPlay(state, me, opp, card, def, action.targetInstanceId);
      } else if (def.type === 'stage') {
        if (me.stage) {
          resetInstanceForLog(me.stage);
          me.log.push(me.stage);
        }
        card.orientation = 'vertical';
        card.underCards = [];
        me.stage = card;
        me.stageUsedThisTurn = false;
        addLog(
          state,
          `${me.name} が${fromSetLabel}ステージ【${def.name}】を設置しました！${costSuffix}`,
          playLogMeta,
        );
      } else if (def.type === 'event') {
        resetInstanceForLog(card);
        me.log.push(card);
        addLog(
          state,
          `${me.name} が${fromSetLabel}イベント【${def.name}】を発動！${costSuffix}`,
          playLogMeta,
        );
        applyEventEffect(state, me, opp, def, action.targetInstanceId);
      }

      return { ok: true, state };
    }

    case 'NEXT_PHASE': {
      if (state.phase === 'main') {
        if (state.turn === 1) {
          state.phase = 'set';
          addLog(state, `先攻1ターン目のためアクションフェイズをスキップ → セットフェイズへ`);
        } else {
          state.phase = 'action';
          addLog(state, `アクションフェイズへ移行しました。`);
        }
        return { ok: true, state };
      }
      if (state.phase === 'action') {
        state.phase = 'set';
        addLog(state, `セットフェイズへ移行しました。`);
        return { ok: true, state };
      }
      if (state.phase === 'set') {
        addLog(state, `${me.name} がターンを終了しました。`);
        endTurn(state);
        return { ok: true, state };
      }
      return { ok: false, error: 'このフェイズでは次に進めません。', state: prevState };
    }

    case 'ATTACK': {
      if (state.phase !== 'action') {
        return { ok: false, error: 'アタックはアクションフェイズのみ可能です。', state: prevState };
      }
      const attacker = me.field.find((c) => c.instanceId === action.attackerId);
      if (!attacker || attacker.orientation !== 'vertical') {
        return { ok: false, error: 'タテ向きのライバーのみアタックできます。', state: prevState };
      }
      if (attacker.cantAttackThisTurn) {
        return { ok: false, error: 'このライバーは効果によりこのターン中攻撃できません。', state: prevState };
      }
      const target = opp.field.find((c) => c.instanceId === action.targetId);
      if (!target || target.orientation !== 'horizontal') {
        return { ok: false, error: '相手のヨコ向きライバーのみ攻撃できます。', state: prevState };
      }

      attacker.orientation = 'horizontal';

      const hasReadyBlocker = opp.field.some(
        (c) =>
          c.orientation === 'vertical' &&
          !c.cantBlockThisTurn &&
          getCardDef(c.cardId).hasBlocker,
      );
      const hasCancelDefense =
        getCancelDefenseOptions(opp, me, 'attack', target).length > 0;

      if (hasReadyBlocker || hasCancelDefense) {
        state.pendingBlock = {
          kind: 'attack',
          attackerPlayerId: me.id,
          attackerInstanceId: attacker.instanceId,
          targetInstanceId: target.instanceId,
          defenderPlayerId: oppId,
        };
        addLog(
          state,
          `⚔️ ${me.name} の【${getCardDef(attacker.cardId).name}】がアタック宣言！（${opp.name} の防御確認中）`,
          { kind: 'action', playerId: me.id, cardId: attacker.cardId },
        );
        return { ok: true, state };
      }

      resolveBattle(state, me.id, attacker, oppId, target);
      return { ok: true, state };
    }

    case 'COLOR_CALL': {
      if (state.phase !== 'action') {
        return { ok: false, error: 'カラーコールはアクションフェイズのみ可能です。', state: prevState };
      }
      const caller = me.field.find((c) => c.instanceId === action.callerId);
      if (!caller || caller.orientation !== 'vertical') {
        return { ok: false, error: 'タテ向きのライバーのみカラーコールできます。', state: prevState };
      }
      if (caller.cantColorCallThisTurn) {
        return { ok: false, error: 'このライバーは効果によりこのターン中カラーコールできません。', state: prevState };
      }
      const colorCard = opp.colorLine.find(
        (c) => c.id === action.targetColorCardId,
      );
      if (!colorCard) {
        return { ok: false, error: '対象のカラーカードが見つかりません。', state: prevState };
      }

      caller.orientation = 'horizontal';

      const hasCancelDefense =
        getCancelDefenseOptions(opp, me, 'color_call').length > 0;
      const hasReadyBlocker = opp.field.some(
        (c) =>
          c.orientation === 'vertical' &&
          !c.cantBlockThisTurn &&
          getCardDef(c.cardId).hasBlocker,
      );
      if (hasReadyBlocker || hasCancelDefense) {
        state.pendingBlock = {
          kind: 'color_call',
          attackerPlayerId: me.id,
          attackerInstanceId: caller.instanceId,
          targetColorCardId: colorCard.id,
          defenderPlayerId: oppId,
        };
        addLog(
          state,
          `🌈 ${me.name} の【${getCardDef(caller.cardId).name}】がカラーコール宣言！（${opp.name} の防御確認中）`,
          { kind: 'action', playerId: me.id, cardId: caller.cardId },
        );
        return { ok: true, state };
      }

      resolveColorCall(state, me.id, caller, colorCard.id, false);
      return { ok: true, state };
    }

    case 'SET_CARD': {
      if (state.phase !== 'set') {
        return { ok: false, error: 'カードのセットはセットフェイズのみ可能です。', state: prevState };
      }
      const card = me.hand.find((c) => c.instanceId === action.cardInstanceId);
      if (!card) {
        return { ok: false, error: 'セットするカードが手札にありません。', state: prevState };
      }
      if (me.setArea) {
        resetInstanceForLog(me.setArea);
        me.log.push(me.setArea);
      }

      me.hand = me.hand.filter((c) => c.instanceId !== card.instanceId);
      me.setArea = card;
      addLog(state, `${me.name} がセットエリアにカードを1枚裏向きでセットしました。`);
      endTurn(state);
      return { ok: true, state };
    }

    case 'SKIP_SET': {
      if (state.phase !== 'set') {
        return { ok: false, error: '現在はセットフェイズではありません。', state: prevState };
      }
      addLog(state, `${me.name} はセットを行わずターンを終了しました。`);
      endTurn(state);
      return { ok: true, state };
    }

    default:
      return { ok: false, error: '不明なアクションです。', state: prevState };
  }
}

function searchTop3ToHand(
  state: GameState,
  me: PlayerState,
  predicate: (def: CardDefinition) => boolean,
  label: string,
): void {
  const top3: CardInstance[] = [];
  for (let i = 0; i < 3; i++) {
    const c = me.deck.pop();
    if (c) top3.push(c);
  }
  if (top3.length === 0) return;
  const eligibleIds = top3
    .filter((c) => predicate(getCardDef(c.cardId)))
    .map((c) => c.instanceId);
  state.pendingChoice = {
    id: `choice-${state.nextLogId++}`,
    playerId: me.id,
    title: `🔍【${label}】デッキ上${top3.length}枚から1枚まで選択`,
    description: '条件に合うカード1枚までを公開して手札に加え、残りを好きな順番でデッキの下に置きます。',
    kind: 'pick_from_cards',
    cards: top3,
    eligibleIds,
    canSkip: true,
    continuation: {
      type: 'search_top_to_hand',
      label,
      returnTo: 'bottom',
      revealPicked: true,
    },
  };
}

function applyLiverOnPlay(
  state: GameState,
  me: PlayerState,
  opp: PlayerState,
  card: CardInstance,
  def: CardDefinition,
  targetInstanceId?: string,
): void {
  // NJ-BP01-122 さくゆいチャンネル: ターン1回、自Lv5以上#ゲーマー登場時、1枚ミル→笹木咲/椎名唯華ライバーなら手札へ
  if (
    me.channel.id === 'NJ-BP01-122' &&
    !me.channelUsedThisTurn &&
    def.level >= 5 &&
    def.tags.includes('#ゲーマー')
  ) {
    me.channelUsedThisTurn = true;
    const milled = millTopCard(state, me.id);
    if (milled) {
      const mDef = getCardDef(milled.cardId);
      if (
        mDef.type === 'liver' &&
        (mDef.name === '笹木咲' || mDef.name === '椎名唯華')
      ) {
        const idx = me.log.findIndex((c) => c.instanceId === milled.instanceId);
        if (idx >= 0) me.log.splice(idx, 1);
        resetInstanceForLog(milled);
        me.hand.push(milled);
        addLog(
          state,
          `🎮【さくゆいチャンネル】めくった【${mDef.name}】を手札に加えました！`,
        );
      }
    }
  }

  getCardEffect(def.id)?.onPlay?.(
    createEffectContext(state),
    me,
    opp,
    card,
    def,
    targetInstanceId,
  );
}

function applyEventEffect(
  state: GameState,
  me: PlayerState,
  opp: PlayerState,
  def: CardDefinition,
  targetInstanceId?: string,
): void {
  getCardEffect(def.id)?.onEvent?.(
    createEffectContext(state),
    me,
    opp,
    def,
    targetInstanceId,
  );
}

export function getVisibleState(
  state: GameState,
  viewer: PlayerId,
): VisibleGameState {
  const maskPlayer = (p: PlayerState): VisiblePlayerState => {
    const isSelf = p.id === viewer;
    return {
      id: p.id,
      name: p.name,
      deckId: p.deckId,
      channel: p.channel,
      channelUnderCount: p.channelUnderCards.length,
      channelUsedThisTurn: p.channelUsedThisTurn,
      stageUsedThisTurn: p.stageUsedThisTurn,
      usedOncePerTurnIds: p.usedOncePerTurnIds,
      deckCount: p.deck.length,
      hand: p.hand.map((c) => ({
        instanceId: c.instanceId,
        cardId: isSelf ? c.cardId : null,
        ...(isSelf && c.artId ? { artId: c.artId } : {}),
        owner: c.owner,
        orientation: c.orientation,
        powerModifier: c.powerModifier,
        playedTurn: c.playedTurn,
        cantStandNextTurn: c.cantStandNextTurn,
        cantColorCallThisTurn: c.cantColorCallThisTurn,
        underCardsCount: c.underCards.length,
      })),
      field: p.field,
      stage: p.stage,
      setArea: p.setArea
        ? {
            instanceId: p.setArea.instanceId,
            cardId: isSelf ? p.setArea.cardId : null,
            ...(isSelf && p.setArea.artId ? { artId: p.setArea.artId } : {}),
            owner: p.setArea.owner,
            orientation: p.setArea.orientation,
            powerModifier: p.setArea.powerModifier,
            playedTurn: p.setArea.playedTurn,
            cantStandNextTurn: p.setArea.cantStandNextTurn,
            cantColorCallThisTurn: p.setArea.cantColorCallThisTurn,
            underCardsCount: p.setArea.underCards.length,
          }
        : null,
      log: p.log,
      colorLine: p.colorLine.map((cc) => ({
        id: cc.id,
        faceUp: cc.faceUp,
        color: cc.faceUp ? cc.color : null,
      })),
      nijiArea: p.nijiArea,
      mulliganDone: p.mulliganDone,
    };
  };

  return {
    turn: state.turn,
    firstPlayer: state.firstPlayer,
    activePlayer: state.activePlayer,
    phase: state.phase,
    viewer,
    players: {
      p1: maskPlayer(state.players.p1),
      p2: maskPlayer(state.players.p2),
    },
    pendingBlock: state.pendingBlock,
    pendingChoice: state.pendingChoice
      ? state.pendingChoice.playerId === viewer
        ? state.pendingChoice
        : {
            ...state.pendingChoice,
            cards: [],
            eligibleIds: [],
          }
      : null,
    lastReveal: state.lastReveal,
    winner: state.winner,
    winReason: state.winReason,
    logs: state.logs,
  };
}

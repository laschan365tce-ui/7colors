import { getCardDef } from '../starterCards.ts';
import { COLOR_LABELS } from '../types.ts';
import type { CardEffectHandler, EffectContext } from './types.ts';

// 共通：登場時、他の自ライバー1枚を +3000（元パワー7000以上なら+5000）
const onPlayBoostOther: CardEffectHandler = {
  playTargetScope: 'my_field',
  onPlay(ctx, me, _opp, card, def, targetId) {
    const others = me.field.filter((c) => c.instanceId !== card.instanceId);
    if (others.length === 0) return;
    const target = targetId
      ? others.find((c) => c.instanceId === targetId)
      : undefined;
    if (target) {
      const tDef = getCardDef(target.cardId);
      const bonus = (tDef.power ?? 0) >= 7000 ? 5000 : 3000;
      target.powerModifier += bonus;
      ctx.addLog(`【登場時】【${tDef.name}】のパワー +${bonus}！`);
    } else {
      ctx.setPendingChoice({
        id: `choice-${ctx.state.nextLogId++}`,
        playerId: me.id,
        title: `【${def.name}】パワーを上げる自ライバーを選択`,
        description:
          '他の自分のライバー1枚を選び、パワーを+3000（元パワー7000以上なら+5000）します。',
        kind: 'pick_from_cards',
        cards: others,
        canSkip: false,
        continuation: {
          type: 'pick_field_effect',
          label: def.name,
          effectKind: 'boost_other_on_play',
        },
      });
    }
  },
};

export const SD_EFFECTS: Record<string, CardEffectHandler> = {
  // ================= SD01 月ノ美兎 =================
  'NJ-SD01-001': {
    onTrigger(ctx, owner, opp) {
      if (opp.field.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: owner.id,
          title: '⚡【月ノ美兎トリガー】カラーコール不可にする相手ライバーを選択',
          description:
            '相手のライバー1枚を選び、このターン中カラーコール不可にします。',
          kind: 'pick_from_cards',
          cards: [...opp.field],
          canSkip: false,
          continuation: {
            type: 'pick_opp_field_effect',
            label: '月ノ美兎トリガー',
            effectKind: 'cant_color_call',
          },
        });
      }
    },
  },
  'NJ-SD01-004': {
    onPlay(ctx, me) {
      if (me.field.length >= 5) return;
      const maxLv = me.nijiArea.length >= 5 ? 2 : 1;
      const cands = me.hand.filter((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'liver' && d.level <= maxLv && d.tags.includes('#JK');
      });
      if (cands.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: `【静凛】手札のLv${maxLv}以下の#JKを登場させてもよい`,
          description: '登場させるライバーを選ぶか、スキップできます。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: true,
          continuation: {
            type: 'optional_zone_pick',
            label: '静凛',
            sourceZone: 'hand',
            actionKind: 'summon_vertical',
          },
        });
      }
    },
  },
  'NJ-SD01-008': onPlayBoostOther,
  'NJ-SD01-010': {
    playTargetScope: 'opp_field',
    onPlay(ctx, me, opp, _card, _def, targetId) {
      const cands = opp.field.filter(
        (c) => c.orientation === 'horizontal' && getCardDef(c.cardId).level <= 2,
      );
      if (cands.length === 0) return;
      const target = targetId
        ? cands.find((c) => c.instanceId === targetId)
        : undefined;
      if (target) {
        target.cantStandNextTurn = true;
        ctx.addLog(
          `❄️【登場時】相手の【${getCardDef(target.cardId).name}】は次ターンタテ不可！`,
        );
      } else {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '❄️【樋口楓】次ターンタテ不可にする相手ライバーを選択',
          description: '相手のヨコのLv2以下ライバー1枚を選んでください。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: false,
          continuation: {
            type: 'pick_opp_field_effect',
            label: '樋口楓',
            effectKind: 'cant_stand',
          },
        });
      }
    },
  },
  'NJ-SD01-013': {
    playTargetScope: 'opp_field',
    onPlay(ctx, me, opp, _card, _def, targetId) {
      const cands = opp.field.filter((c) => c.orientation === 'horizontal');
      if (cands.length === 0) return;
      const target = targetId
        ? cands.find((c) => c.instanceId === targetId)
        : undefined;
      if (target) {
        target.cantStandNextTurn = true;
        ctx.addLog(
          `❄️【登場時】相手の【${getCardDef(target.cardId).name}】は次ターンタテ不可！`,
        );
      } else {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '❄️【樋口楓】次ターンタテ不可にする相手ライバーを選択',
          description: '相手のヨコのライバー1枚を選んでください。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: false,
          continuation: {
            type: 'pick_opp_field_effect',
            label: '樋口楓',
            effectKind: 'cant_stand',
          },
        });
      }
    },
  },
  'NJ-SD01-014': {
    playTargetScope: 'my_field',
    onEvent(ctx, me, _opp, _def, targetId) {
      if (me.field.length === 0) return;
      const target = targetId
        ? me.field.find((c) => c.instanceId === targetId)
        : undefined;
      if (target) {
        target.powerModifier += 5000;
        ctx.addLog(`【筋肉愛】【${getCardDef(target.cardId).name}】のパワー +5000！`);
      } else {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '【筋肉愛】パワーを+5000する自ライバーを選択',
          description: '自分のライバー1枚を選び、このターン中パワーを+5000します。',
          kind: 'pick_from_cards',
          cards: [...me.field],
          canSkip: false,
          continuation: {
            type: 'pick_field_effect',
            label: '筋肉愛',
            effectKind: 'boost_5000',
          },
        });
      }
    },
  },
  'NJ-SD01-015': {
    playTargetScope: 'opp_field',
    onEvent(ctx, me, opp, _def, targetId) {
      const cands = opp.field.filter(
        (c) => c.orientation === 'horizontal' && getCardDef(c.cardId).level <= 6,
      );
      if (cands.length === 0) return;
      const target = targetId
        ? cands.find((c) => c.instanceId === targetId)
        : undefined;
      if (target) {
        opp.field = opp.field.filter((c) => c.instanceId !== target.instanceId);
        ctx.resetInstanceForLog(target);
        opp.log.push(target);
        ctx.addLog(`【圧】相手の【${getCardDef(target.cardId).name}】をログに送りました！`);
      } else {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '【圧】ログに送る相手ライバーを選択',
          description: '相手のヨコのLv6以下ライバー1枚をログに送ります。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: false,
          continuation: {
            type: 'pick_opp_field_effect',
            label: '圧',
            effectKind: 'send_to_log',
          },
        });
      }
    },
  },
  'NJ-SD01-016': {
    hasActivateMain: true,
    activateLabel: '🏟️ NEVER GLOW UP (+1000)',
    activateTargetScope: 'my_field',
    onActivateStage(ctx, me, _opp, targetId) {
      const jkCount = me.field.filter((c) =>
        getCardDef(c.cardId).tags.includes('#JK'),
      ).length;
      if (jkCount < 3) {
        return '#JK を持つ自分のライバーが3枚以上必要です。';
      }
      const target = me.field.find((c) => c.instanceId === targetId) ?? me.field[0];
      if (!target) return '対象のライバーがいません。';
      me.stageUsedThisTurn = true;
      target.powerModifier += 1000;
      ctx.addLog(
        `【NEVER GLOW UP】効果で【${getCardDef(target.cardId).name}】のパワー+1000！`,
      );
      return null;
    },
  },

  // ================= SD02 葛葉 =================
  'NJ-SD02-001': {
    hasActivateMain: true,
    activateLabel: '📺 葛葉CH (トップ1枚ログ)',
    onActivateChannel(ctx, me) {
      me.channelUsedThisTurn = true;
      const milled = ctx.millTopCard(me.id);
      ctx.addLog(
        `【葛葉チャンネル 起動メイン】デッキ上から【${milled ? getCardDef(milled.cardId).name : 'なし'}】をログに置きました (ログ ${me.log.length} 枚)。`,
      );
      return null;
    },
    onTrigger(ctx, owner, opp) {
      ctx.millTopCard(owner.id);
      if (ctx.state.winner !== null) return;
      if (owner.log.length >= 20) {
        const cands = opp.field.filter(
          (c) => ctx.getEffectivePower(opp, c, false) <= 4000,
        );
        if (cands.length > 0) {
          ctx.setPendingChoice({
            id: `choice-${ctx.state.nextLogId++}`,
            playerId: owner.id,
            title: '⚡【葛葉トリガー】ログに送る相手ライバーを選択',
            description:
              'ログ20枚以上！パワー4000以下の相手のライバー1枚をログに送ります。',
            kind: 'pick_from_cards',
            cards: cands,
            canSkip: false,
            continuation: {
              type: 'pick_opp_field_effect',
              label: '葛葉トリガー',
              effectKind: 'send_to_log',
            },
          });
        }
      }
    },
  },
  'NJ-SD02-004': onPlayBoostOther,
  'NJ-SD02-005': {
    onPlay(ctx, me, _opp, card) {
      let total = 0;
      const revealed = [];
      for (let i = 0; i < 3; i++) {
        const c = me.deck.pop();
        if (c) {
          revealed.push(c);
          const d = getCardDef(c.cardId);
          if (d.type === 'liver' && d.power) total += d.power;
        }
      }
      me.deck.unshift(...revealed);
      card.powerModifier += total;
      ctx.setReveal(
        `👁️ ${me.name} が【イブラヒム】で公開した3枚 (パワー +${total})`,
        revealed.map((c) => c.cardId),
      );
      ctx.addLog(`【登場時】イブラヒムがデッキ上3枚を公開！このターン中パワー +${total}！`);
    },
  },
  'NJ-SD02-013': {
    playTargetScope: 'opp_field',
    onPlay(ctx, me, opp, _card, _def, targetId) {
      if (me.log.length < 20) return;
      const enqueueReturnLog = () => {
        const logCands = me.log.filter((c) => {
          const d = getCardDef(c.cardId);
          return d.type === 'liver' && d.level <= 2;
        });
        if (logCands.length > 0) {
          ctx.setPendingChoice({
            id: `choice-${ctx.state.nextLogId++}`,
            playerId: me.id,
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
      };

      const target = targetId
        ? opp.field.find((c) => c.instanceId === targetId)
        : undefined;
      if (target) {
        target.powerModifier -= 4000;
        ctx.addLog(
          `【登場時】ログ20枚以上！相手の【${getCardDef(target.cardId).name}】のパワー -4000！`,
        );
        enqueueReturnLog();
      } else if (opp.field.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '【葛葉】パワーを-4000する相手ライバーを選択',
          description:
            'ログ20枚以上！相手のライバー1枚を選び、パワーを-4000します。',
          kind: 'pick_from_cards',
          cards: [...opp.field],
          canSkip: false,
          continuation: {
            type: 'pick_opp_field_effect',
            label: '葛葉',
            effectKind: 'power_down_4000',
            thenReturnLogLv2: true,
          },
        });
      } else {
        enqueueReturnLog();
      }
    },
  },
  'NJ-SD02-014': {
    playTargetScope: 'opp_field',
    onEvent(ctx, me, opp, _def, targetId) {
      const cands = opp.field.filter((c) => getCardDef(c.cardId).level <= 5);
      if (cands.length === 0) return;
      const target = targetId
        ? cands.find((c) => c.instanceId === targetId)
        : undefined;
      if (target) {
        target.powerModifier -= 10000;
        const p = ctx.getEffectivePower(opp, target, true);
        ctx.addLog(
          `【遊戯開始】相手の【${getCardDef(target.cardId).name}】パワー -10000 (現在P${p})！`,
        );
        if (p <= 0) {
          opp.field = opp.field.filter((c) => c.instanceId !== target.instanceId);
          ctx.resetInstanceForLog(target);
          opp.log.push(target);
          ctx.addLog(`パワー0以下になったためログに送りました！`);
        }
      } else {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '【遊戯開始】パワーを-10000する相手ライバーを選択',
          description:
            '相手のLv5以下ライバー1枚を選びパワー-10000（0以下ならログへ送ります）。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: false,
          continuation: {
            type: 'pick_opp_field_effect',
            label: '遊戯開始',
            effectKind: 'power_down_10000_kill',
          },
        });
      }
    },
  },
  'NJ-SD02-015': {
    playTargetScope: 'opp_field',
    onEvent(ctx, me, opp, _def, targetId) {
      const enqueueExAlbio = () => {
        if (me.field.length < 5) {
          const cands = me.log.filter((c) => {
            const d = getCardDef(c.cardId);
            return d.type === 'liver' && d.level <= 2 && d.name === 'エクス・アルビオ';
          });
          if (cands.length > 0) {
            ctx.setPendingChoice({
              id: `choice-${ctx.state.nextLogId++}`,
              playerId: me.id,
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
      };

      const target = targetId
        ? opp.field.find((c) => c.instanceId === targetId)
        : undefined;
      if (target) {
        target.powerModifier -= 3000;
        ctx.addLog(
          `【英雄の一撃】相手の【${getCardDef(target.cardId).name}】パワー -3000！`,
        );
        enqueueExAlbio();
      } else if (opp.field.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '【英雄の一撃】パワーを-3000する相手ライバーを選択',
          description: '相手のライバー1枚を選び、パワーを-3000します。',
          kind: 'pick_from_cards',
          cards: [...opp.field],
          canSkip: false,
          continuation: {
            type: 'pick_opp_field_effect',
            label: '英雄の一撃',
            effectKind: 'power_down_3000',
            thenSummonExAlbio: true,
          },
        });
      } else {
        enqueueExAlbio();
      }
    },
  },
  'NJ-SD02-016': {
    hasActivateMain: true,
    activateLabel: '🏟️ 吸血鬼の夜',
    onActivateStage(ctx, me) {
      if (!me.stage) return 'ステージがありません。';
      me.stageUsedThisTurn = true;
      const top = me.deck.pop();
      if (top) {
        me.stage.underCards.push(top);
        ctx.addLog(`【吸血鬼の夜】デッキ上1枚を下に入れました (${me.stage.underCards.length}/3)。`);
        if (me.deck.length === 0) {
          ctx.checkDeckOut(me.id);
          return null;
        }
      }
      if (me.stage.underCards.length >= 3) {
        const under = me.stage.underCards;
        const stg = me.stage;
        me.stage = null;
        ctx.resetInstanceForLog(stg);
        me.deck.unshift(stg, ...under);
        const cands = me.log.filter((c) => {
          const d = getCardDef(c.cardId);
          return d.type === 'liver' && d.level <= 4 && d.name === '葛葉';
        });
        if (cands.length > 0 && me.field.length < 5) {
          ctx.setPendingChoice({
            id: `choice-${ctx.state.nextLogId++}`,
            playerId: me.id,
            title: '🏟️【吸血鬼の夜】ログから登場させる「葛葉」を選択',
            description: '3枚達成！ログのLv4以下の「葛葉」1枚を登場させられます。',
            kind: 'pick_from_cards',
            cards: cands,
            canSkip: true,
            continuation: {
              type: 'optional_zone_pick',
              label: '吸血鬼の夜',
              sourceZone: 'log',
              actionKind: 'summon_vertical',
            },
          });
        }
      }
      return null;
    },
  },

  // ================= SD03 笹木咲 =================
  'NJ-SD03-001': {
    onTrigger(ctx, owner) {
      if (owner.hand.length < 5) {
        const drawn = ctx.drawCards(owner.id, 5 - owner.hand.length);
        ctx.addLog(`トリガー効果で ${owner.name} が ${drawn} 枚ドロー（手札5枚）！`);
      }
    },
  },
  'NJ-SD03-004': onPlayBoostOther,
  'NJ-SD03-005': {
    onPlay(ctx, me, _opp, _card, def) {
      if (me.field.length >= 5) return;
      const cands = me.log.filter((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'liver' && d.level <= 1 && ctx.hasSharedTag(def, d);
      });
      if (cands.length > 0) {
        const stand = me.nijiArea.length >= 5;
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: `【笹木咲】ログのLv1以下を${stand ? 'タテ' : 'ヨコ'}で登場させてもよい`,
          description: '登場させるライバーを選ぶか、スキップできます。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: true,
          continuation: {
            type: 'optional_zone_pick',
            label: '笹木咲',
            sourceZone: 'log',
            actionKind: stand ? 'summon_vertical' : 'summon_horizontal',
          },
        });
      }
    },
  },
  'NJ-SD03-006': {
    onStand(ctx, owner) {
      const drawn = ctx.drawCards(owner.id, 1);
      if (drawn > 0) {
        ctx.addLog(`【タテになった時】本間ひまわりの効果で ${owner.name} が1枚ドロー！`);
      }
    },
  },
  'NJ-SD03-007': {
    onPlay(ctx, me) {
      if (me.nijiArea.length >= 5) {
        const drawn = ctx.drawCards(me.id, 1);
        if (drawn > 0) ctx.addLog(`【登場時】にじ5枚以上！1枚ドロー！`);
      }
    },
  },
  'NJ-SD03-014': {
    playTargetScope: 'opp_field',
    onEvent(ctx, me, opp, _def, targetId) {
      const cands = opp.field.filter((c) => getCardDef(c.cardId).level <= 5);
      if (cands.length === 0) return;
      const target = targetId
        ? cands.find((c) => c.instanceId === targetId)
        : undefined;
      if (target) {
        opp.field = opp.field.filter((c) => c.instanceId !== target.instanceId);
        ctx.resetInstanceForLog(target);
        if (opp.setArea) {
          opp.log.push(target);
          ctx.addLog(
            `【ばぁっ！】相手のセットエリアが埋まっているため【${getCardDef(target.cardId).name}】をログに送りました！`,
          );
        } else {
          opp.setArea = target;
          ctx.addLog(
            `【ばぁっ！】相手の【${getCardDef(target.cardId).name}】をセットエリアに送りました！`,
          );
        }
      } else {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '【ばぁっ！】セットエリアに送る相手ライバーを選択',
          description: '相手のLv5以下のライバー1枚をセットエリアに送ります。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: false,
          continuation: {
            type: 'pick_opp_field_effect',
            label: 'ばぁっ！',
            effectKind: 'send_to_set',
          },
        });
      }
    },
  },
  'NJ-SD03-015': {
    onEvent(ctx, me, opp) {
      for (const p of [me, opp]) {
        for (const c of p.field) {
          ctx.resetInstanceForLog(c);
          p.log.push(c);
        }
        p.field = [];
      }
      ctx.addLog(`💥【怒りの台パン】フィールドのライバーすべてがログに送られました！`);
    },
  },
  'NJ-SD03-016': {
    hasActivateMain: true,
    activateLabel: '🏟️ リロードポイント',
    onActivateStage(ctx, me, _opp, _targetId, costHandId) {
      if (!me.stage) return 'ステージがありません。';
      if (me.hand.length === 0) return '下に置く手札がありません。';
      const handCard = costHandId
        ? me.hand.find((c) => c.instanceId === costHandId)
        : undefined;
      if (!handCard) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '🏟️【リロードポイント】ステージの下に置く手札を1枚選択',
          description: '手札から1枚を選んで下に置き、1枚ドローします。',
          kind: 'pick_from_hand',
          cards: [...me.hand],
          canSkip: true,
          continuation: {
            type: 'discard_hand_for_effect',
            label: 'リロードポイント',
            effectKind: 'reload_point_stage',
            sourceInstanceId: me.stage.instanceId,
          },
        });
        return null;
      }
      me.stageUsedThisTurn = true;
      me.hand = me.hand.filter((c) => c.instanceId !== handCard.instanceId);
      me.stage.underCards.push(handCard);
      ctx.drawCards(me.id, 1);
      ctx.addLog(`【リロードポイント】手札1枚を下に置き1枚ドロー (${me.stage.underCards.length}/3)。`);
      if (ctx.state.winner !== null) return null;
      if (me.stage.underCards.length >= 3) {
        const under = me.stage.underCards;
        const stg = me.stage;
        me.stage = null;
        ctx.resetInstanceForLog(stg);
        me.deck.unshift(stg, ...under);
        ctx.drawCards(me.id, 1);
        ctx.addLog(`【リロードポイント】3枚達成！さらに1枚ドロー！`);
      }
      return null;
    },
  },

  // ================= SD04 加賀美ハヤト =================
  'NJ-SD04-001': {
    onTrigger(ctx, _owner, opp) {
      ctx.revealOneColorCard(opp.id);
    },
  },
  'NJ-SD04-007': onPlayBoostOther,
  'NJ-SD04-011': {
    onStand(ctx, _owner, opp) {
      ctx.addLog(`【タテになった時】夜見れなの効果発動！`);
      ctx.revealOneColorCard(opp.id);
    },
  },
  'NJ-SD04-012': {
    onPlay(ctx, me, opp) {
      ctx.revealOneColorCard(opp.id);
      if (ctx.state.winner === null) {
        const selfHidden = me.colorLine.find((c) => !c.faceUp);
        if (selfHidden) {
          selfHidden.faceUp = true;
          ctx.addLog(
            `【登場時】${me.name} のカラーカード【${COLOR_LABELS[selfHidden.color]}】も表になりました！`,
          );
        }
      }
    },
  },
  'NJ-SD04-014': {
    onEvent(ctx: EffectContext, me, opp, def) {
      ctx.revealOneColorCard(opp.id);
      if (
        ctx.state.winner === null &&
        ctx.allColorCardsFaceUp(opp) &&
        me.field.length < 5
      ) {
        const cands = me.log.filter((c) => {
          const d = getCardDef(c.cardId);
          return d.type === 'liver' && d.level <= 1 && ctx.hasSharedTag(def, d);
        });
        if (cands.length > 0) {
          ctx.setPendingChoice({
            id: `choice-${ctx.state.nextLogId++}`,
            playerId: me.id,
            title: '【スリーブ交換】ログのLv1以下をヨコで登場させてもよい',
            description: '登場させるライバーを選ぶか、スキップできます。',
            kind: 'pick_from_cards',
            cards: cands,
            canSkip: true,
            continuation: {
              type: 'optional_zone_pick',
              label: 'スリーブ交換',
              sourceZone: 'log',
              actionKind: 'summon_horizontal',
            },
          });
        }
      }
    },
  },
  'NJ-SD04-015': {
    playTargetScope: 'opp_field',
    onEvent(ctx, me, opp, _def, targetId) {
      const cands = opp.field.filter((c) => getCardDef(c.cardId).level <= 5);
      if (cands.length === 0) return;
      const target = targetId
        ? cands.find((c) => c.instanceId === targetId)
        : undefined;
      if (target) {
        opp.field = opp.field.filter((c) => c.instanceId !== target.instanceId);
        ctx.resetInstanceForLog(target);
        opp.hand.push(target);
        ctx.addLog(`【大爆発】相手の【${getCardDef(target.cardId).name}】を手札に戻しました！`);
      } else {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '【大爆発】手札に戻す相手ライバーを選択',
          description: '相手のLv5以下のライバー1枚を手札に戻します。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: false,
          continuation: {
            type: 'pick_opp_field_effect',
            label: '大爆発',
            effectKind: 'bounce_to_hand',
          },
        });
      }
    },
  },
};

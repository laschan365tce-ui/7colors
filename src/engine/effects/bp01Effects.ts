import { getCardDef } from '../starterCards.ts';
import type { CardEffectHandler } from './types.ts';

export const BP01_EFFECTS: Record<string, CardEffectHandler> = {
  // ================= ソル (剣持刀也 / でびでび・でびる) =================
  'NJ-BP01-001': {
    hasActivateMain: true,
    activateLabel: '📺 剣持CH (#弾丸パワー加算)',
    onActivateChannel(ctx, me) {
      const helpers = me.field.filter((c) => {
        const d = getCardDef(c.cardId);
        return (
          c.orientation === 'vertical' &&
          d.name !== '剣持刀也' &&
          d.tags.includes('#弾丸')
        );
      });
      const kenmochis = me.field.filter(
        (c) => getCardDef(c.cardId).name === '剣持刀也',
      );
      if (helpers.length === 0 || kenmochis.length === 0) {
        return '「剣持刀也」と、タテ向きの他#弾丸ライバー1体が必要です。';
      }
      ctx.setPendingChoice({
        id: `choice-${ctx.state.nextLogId++}`,
        playerId: me.id,
        title: '📺【剣持刀也チャンネル】ヨコにする#弾丸ライバーを選択',
        description:
          'タテ向きの他の#弾丸ライバー1枚をヨコにし、そのパワーを「剣持刀也」に加算します。',
        kind: 'pick_from_cards',
        cards: helpers,
        canSkip: true,
        continuation: {
          type: 'pick_field_effect',
          label: '剣持刀也チャンネル',
          effectKind: 'kenmochi_ch_pick_helper',
        },
      });
      return null;
    },
    onTrigger(ctx, owner, opp) {
      const cands = opp.field.filter((c) => c.orientation === 'horizontal');
      if (cands.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: owner.id,
          title: '❄️【剣持刀也トリガー】次ターンタテ不可にする相手ライバーを選択',
          description: '相手のヨコのライバー1枚を選び、次のターンタテ不可にします。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: false,
          continuation: {
            type: 'pick_opp_field_effect',
            label: '剣持刀也トリガー',
            effectKind: 'cant_stand',
          },
        });
      }
    },
  },
  'NJ-BP01-002': {
    onTrigger(ctx, owner) {
      if (owner.field.length >= 5) {
        ctx.shuffleDeck(owner.id);
        return;
      }
      const cands = owner.deck.filter((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'liver' && d.level <= 1 && d.name === 'でびでび・でびる';
      });
      if (cands.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: owner.id,
          title: '⚡【でびでび・でびるトリガー】デッキから登場させるカードを選択',
          description:
            'デッキのLv1以下の「でびでび・でびる」1枚を登場させられます（その後シャッフル）。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: true,
          continuation: {
            type: 'optional_zone_pick',
            label: 'でびでび・でびるトリガー',
            sourceZone: 'deck',
            actionKind: 'summon_vertical',
          },
        });
      } else {
        ctx.shuffleDeck(owner.id);
      }
    },
  },
  'NJ-BP01-003': {
    onPlay(ctx, me) {
      ctx.searchTop3ToHand(me, (d) => d.tags.includes('#弾丸'), '家長むぎ');
    },
  },
  'NJ-BP01-009': {
    onPlay(ctx, me, _opp, card) {
      const names = new Set(
        me.log
          .filter((c) => getCardDef(c.cardId).type === 'liver')
          .map((c) => getCardDef(c.cardId).name),
      );
      if (names.has('家長むぎ') && names.has('伏見ガク') && names.has('夕陽リリ')) {
        card.allColorsThisTurn = true;
        ctx.addLog(`🌈【剣持刀也】ログに咎人＆ハッピートリガー集結！このターン全7色獲得！`);
      }
    },
  },
  'NJ-BP01-012': {
    onPlay(ctx, me) {
      ctx.searchTop3ToHand(
        me,
        (d) => d.tags.includes('#お嬢様') || d.tags.includes('#ふわふわ'),
        '鷹宮リオン',
      );
    },
  },
  'NJ-BP01-014': {
    playTargetScope: 'opp_field',
    onPlay(ctx, me, opp, card, _def, targetId) {
      const others = me.field.filter((c) => c.instanceId !== card.instanceId);
      const hasOppTgt = opp.field.some(
        (c) => c.orientation === 'horizontal' && getCardDef(c.cardId).level <= 2,
      );
      if (others.length > 0 && hasOppTgt) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '【鷹宮リオン】他の自ライバー1枚をログに置いてもよい',
          description:
            'ログに置く自ライバーを選ぶと相手のLv2以下のヨコのライバー1枚をログに置きます。スキップも可能です。',
          kind: 'pick_from_cards',
          cards: others,
          canSkip: true,
          continuation: {
            type: 'sacrifice_field_for_effect',
            label: '鷹宮リオン',
            effectKind: 'kill_opp_lv2_rest',
            targetInstanceId: targetId,
          },
        });
      }
    },
  },
  'NJ-BP01-016': {
    onStand(ctx, owner, opp) {
      const cands = opp.field.filter((c) => c.orientation === 'vertical');
      if (cands.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: owner.id,
          title: '【月ノ美兎】ヨコにする相手ライバーを選択',
          description: '相手のタテ向きのライバー1枚をヨコにします。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: false,
          continuation: {
            type: 'pick_opp_field_effect',
            label: '月ノ美兎',
            effectKind: 'rest',
          },
        });
      }
    },
  },
  'NJ-BP01-026': {
    onPlay(ctx, me) {
      const maxCnt = Math.min(me.nijiArea.length >= 6 ? 3 : 1, 5 - me.field.length);
      if (maxCnt <= 0) return;
      const cands = me.log.filter((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'liver' && d.level <= 1 && d.tags.includes('#ふわふわ');
      });
      if (cands.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: `【レン ゾット】ログからヨコで登場させる#ふわふわを選択（最大${maxCnt}枚）`,
          description: `ログのLv1以下の#ふわふわライバーを${maxCnt}枚まで選び、ヨコで登場させられます。`,
          kind: maxCnt > 1 ? 'pick_multiple' : 'pick_from_cards',
          cards: cands,
          maxSelect: Math.min(maxCnt, cands.length),
          minSelect: 0,
          canSkip: true,
          continuation: {
            type: 'optional_zone_pick',
            label: 'レン ゾット',
            sourceZone: 'log',
            actionKind: 'summon_horizontal',
          },
        });
      }
    },
  },
  'NJ-BP01-027': {
    playTargetScope: 'opp_field',
    onEvent(ctx, me, opp, _def, targetId) {
      const cands = opp.field.filter((c) => c.orientation === 'horizontal');
      if (cands.length === 0) return;
      const target = targetId
        ? cands.find((c) => c.instanceId === targetId)
        : undefined;
      if (target) {
        target.cantStandNextTurn = true;
        ctx.addLog(
          `❄️【寝かしつけ】相手の【${getCardDef(target.cardId).name}】は次ターンタテ不可！`,
        );
      } else {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '❄️【寝かしつけ】次ターンタテ不可にする相手ライバーを選択',
          description: '相手のヨコのライバー1枚を選び、次のターンタテ不可にします。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: false,
          continuation: {
            type: 'pick_opp_field_effect',
            label: '寝かしつけ',
            effectKind: 'cant_stand',
          },
        });
      }
    },
  },
  'NJ-BP01-028': {
    onEvent(ctx, me) {
      if (me.log.length < 20 || me.field.length >= 5) return;
      const debirus = me.log.filter((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'liver' && d.name === 'でびでび・でびる' && d.level <= 4;
      });
      const rions = me.log.filter((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'liver' && d.name === '鷹宮リオン' && d.level <= 4;
      });
      if (debirus.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '🌙【月夜にかかる魔法】登場させる「でびでび・でびる」を選択',
          description:
            'ログからLv4以下の「でびでび・でびる」1枚までを登場させられます（その後、合計Lv4以下になるよう「鷹宮リオン」も選択可能）。',
          kind: 'pick_from_cards',
          cards: debirus,
          canSkip: true,
          continuation: {
            type: 'optional_zone_pick',
            label: '月夜にかかる魔法',
            sourceZone: 'log',
            actionKind: 'tsukiyo_pick_debiru',
          },
        });
      } else if (rions.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '🌙【月夜にかかる魔法】登場させる「鷹宮リオン」を選択',
          description: 'ログからLv4以下の「鷹宮リオン」1枚までを登場させられます。',
          kind: 'pick_from_cards',
          cards: rions,
          canSkip: true,
          continuation: {
            type: 'optional_zone_pick',
            label: '月夜にかかる魔法',
            sourceZone: 'log',
            actionKind: 'summon_vertical',
          },
        });
      }
    },
  },

  // ================= ルナ (イブラヒム / 椎名唯華) =================
  'NJ-BP01-031': {
    hasActivateMain: true,
    activateLabel: '📺 イブラヒムCH (熱き勝負師たち設置)',
    onActivateChannel(ctx, me) {
      const stg = me.hand.find((c) => getCardDef(c.cardId).name === '熱き勝負師たち');
      if (!stg) return '手札に「熱き勝負師たち」がありません。';
      me.channelUsedThisTurn = true;
      me.hand = me.hand.filter((c) => c.instanceId !== stg.instanceId);
      if (me.stage) {
        ctx.resetInstanceForLog(me.stage);
        me.log.push(me.stage);
      }
      stg.orientation = 'vertical';
      me.stage = stg;
      me.stageUsedThisTurn = false;
      ctx.addLog(`【イブラヒムチャンネル】手札から【熱き勝負師たち】を無料設置！`);
      return null;
    },
    onTrigger(ctx, owner, opp) {
      if (ctx.revealTop3SameLevel(owner.id)) {
        const cands = opp.field.filter(
          (c) =>
            c.orientation === 'horizontal' &&
            ctx.getEffectivePower(opp, c, false) <= 8000,
        );
        if (cands.length > 0) {
          ctx.setPendingChoice({
            id: `choice-${ctx.state.nextLogId++}`,
            playerId: owner.id,
            title: '⚡【イブラヒムトリガー】ログに送る相手ライバーを選択',
            description:
              '同Lv達成！相手のヨコでパワー8000以下のライバー1枚をログに送ります。',
            kind: 'pick_from_cards',
            cards: cands,
            canSkip: false,
            continuation: {
              type: 'pick_opp_field_effect',
              label: 'イブラヒムトリガー',
              effectKind: 'send_to_log',
            },
          });
        }
      }
    },
  },
  'NJ-BP01-032': {
    onTrigger(ctx, owner, opp) {
      ctx.shuffleDeck(owner.id);
      const milled = ctx.millTopCard(owner.id);
      if (milled && ctx.state.winner === null) {
        const d = getCardDef(milled.cardId);
        if (d.type === 'event' && d.tags.includes('#ゲーマー')) {
          ctx.addLog(`👻【椎名唯華トリガー】めくれた【${d.name}】を即発動！`);
          ctx.applyEventEffect(owner, opp, d);
        }
      }
    },
  },
  'NJ-BP01-033': {
    onPlay(ctx, me) {
      const cands = me.log.filter((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'event' && d.tags.includes('#ゲーマー');
      });
      if (cands.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '【赤羽葉子】ログの#ゲーマーイベントをデッキ下に戻して1ドローしてもよい',
          description: 'デッキ下に戻すイベントを選ぶか、スキップできます。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: true,
          continuation: {
            type: 'optional_zone_pick',
            label: '赤羽葉子',
            sourceZone: 'log',
            actionKind: 'return_event_to_bottom_draw1',
          },
        });
      }
    },
  },
  'NJ-BP01-036': {
    onPlay(ctx, me, _opp, card) {
      const res = ctx.revealTop3CheckLv3(me.id);
      if (res.hasNonLv3) {
        ctx.addLog(
          `【イブラヒム】公開カードにLv3以外が含まれていたため、自身をログに置きます！`,
        );
        ctx.sendOwnFieldCardToLogByEffect(me.id, card);
      }
    },
  },
  'NJ-BP01-038': {
    onPlay(ctx, me, opp, card) {
      if (ctx.revealTop3SameLevel(me.id)) {
        ctx.revealOneColorCard(opp.id);
        if (ctx.state.winner !== null) return;
        const cands = me.field.filter((c) =>
          getCardDef(c.cardId).tags.includes('#勝負師'),
        );
        if (cands.length === 1) {
          cands[0]!.allColorsThisTurn = true;
          ctx.addLog(
            `🌈【イブラヒム】【${getCardDef(cands[0]!.cardId).name}】はこのターン全7色獲得！`,
          );
        } else if (cands.length >= 2) {
          ctx.setPendingChoice({
            id: `choice-${ctx.state.nextLogId++}`,
            playerId: me.id,
            title: '🌈【イブラヒム】すべての色を得る#勝負師ライバーを選択',
            description: 'このターン中、すべての色を得る自分の#勝負師ライバー1枚を選んでください。',
            kind: 'pick_from_cards',
            cards: cands,
            canSkip: false,
            continuation: {
              type: 'pick_field_effect',
              label: 'イブラヒム',
              effectKind: 'grant_all_colors',
            },
          });
        } else {
          card.allColorsThisTurn = true;
        }
      }
    },
  },
  'NJ-BP01-039': {
    onPlay(ctx, me, opp) {
      if (ctx.revealTop3SameLevel(me.id)) {
        if (me.field.length < 5) {
          const cands = me.log.filter((c) => {
            const d = getCardDef(c.cardId);
            return d.type === 'liver' && d.level <= 3 && d.tags.includes('#勝負師');
          });
          if (cands.length > 0) {
            ctx.setPendingChoice({
              id: `choice-${ctx.state.nextLogId++}`,
              playerId: me.id,
              title: '🎲【イブラヒムLv5】ログのLv3以下#勝負師をヨコで登場させてもよい',
              description: '同Lv達成！登場させるライバーを選ぶか、スキップできます。',
              kind: 'pick_from_cards',
              cards: cands,
              canSkip: true,
              continuation: {
                type: 'optional_zone_pick',
                label: 'イブラヒムLv5',
                sourceZone: 'log',
                actionKind: 'summon_horizontal',
              },
            });
          }
        }
      } else {
        ctx.revealOneColorCard(opp.id);
      }
    },
  },
  'NJ-BP01-041': {
    // 同じ#を持つイベント発動時、フィールドの自身は2枚分コスト
    costValueFor(playingDef, selfDef) {
      if (
        playingDef.type === 'event' &&
        playingDef.tags.some((t) => selfDef.tags.includes(t))
      ) {
        return 2;
      }
      return 1;
    },
  },
  'NJ-BP01-043': {
    onPlay(ctx, me, opp) {
      ctx.shuffleDeck(me.id);
      const milled = ctx.millTopCard(me.id);
      if (milled && ctx.state.winner === null) {
        const md = getCardDef(milled.cardId);
        if (md.type === 'event' && md.tags.includes('#ゲーマー')) {
          ctx.addLog(`👻【椎名唯華Lv5】めくれた【${md.name}】を即発動！`);
          ctx.applyEventEffect(me, opp, md);
        } else {
          const spirit = me.log.find((c) => getCardDef(c.cardId).name === '霊の導き');
          if (spirit) {
            me.log = me.log.filter((c) => c.instanceId !== spirit.instanceId);
            me.hand.push(spirit);
            ctx.addLog(`【椎名唯華Lv5】ログから【霊の導き】を手札に加えました！`);
          }
        }
      }
    },
  },
  'NJ-BP01-047': {
    onPlay(ctx, me, _opp, card) {
      if (me.hand.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '【舞元啓介】手札1枚をログに置いてデッキ上3枚から同じ#をサーチしますか？',
          description: 'ログに置く手札1枚を選ぶか、発動しない（スキップ）を選べます。',
          kind: 'pick_from_hand',
          cards: [...me.hand],
          canSkip: true,
          continuation: {
            type: 'discard_hand_for_effect',
            label: '舞元啓介',
            effectKind: 'search_top3_same_tag',
            sourceInstanceId: card.instanceId,
          },
        });
      }
    },
  },
  'NJ-BP01-051': {
    onPlay(ctx, me, _opp, card) {
      const res = ctx.revealTop3CheckLv3(me.id);
      if (res.allLv3) {
        ctx.drawCards(me.id, 1);
        card.powerModifier += 4000;
        ctx.addLog(
          `🎲【レイン・パターソン】すべてLv3達成！カード1枚を引き、このターン中パワー+4000！`,
        );
      }
    },
  },
  'NJ-BP01-052': {
    hasActivateMain: true,
    activateLabel: '🔫 レイン起動 (同LvでBLK封じ)',
    onActivateLiver(ctx, me, opp, liver, targetId) {
      me.usedOncePerTurnIds.push(liver.instanceId);
      if (ctx.revealTop3SameLevel(me.id) && opp.field.length > 0) {
        const target = targetId
          ? opp.field.find((c) => c.instanceId === targetId)
          : undefined;
        if (target) {
          target.cantBlockThisTurn = true;
          ctx.addLog(
            `【レイン・パターソン】相手の【${getCardDef(target.cardId).name}】はこのターン中ブロッカー不可！`,
          );
        } else {
          ctx.setPendingChoice({
            id: `choice-${ctx.state.nextLogId++}`,
            playerId: me.id,
            title: '🔫【レイン・パターソン】ブロッカー不可にする相手ライバーを選択',
            description:
              '同Lv達成！相手のライバー1枚を選び、このターン中ブロッカー不可にします。',
            kind: 'pick_from_cards',
            cards: [...opp.field],
            canSkip: false,
            continuation: {
              type: 'pick_opp_field_effect',
              label: 'レイン・パターソン',
              effectKind: 'cant_block',
            },
          });
        }
      }
      return null;
    },
  },
  'NJ-BP01-053': {
    playTargetScope: 'opp_field',
    onEvent(ctx, me, opp, _def, targetId) {
      if (opp.field.length === 0) return;
      const target = targetId
        ? opp.field.find((c) => c.instanceId === targetId)
        : undefined;
      if (target) {
        target.powerModifier -= 2000;
        target.cantAttackThisTurn = true;
        target.cantColorCallThisTurn = true;
        target.cantBlockThisTurn = true;
        ctx.addLog(
          `👻【赤羽葉子のこわいはなし】相手の【${getCardDef(target.cardId).name}】パワー-2000＆行動・ブロック封じ！`,
        );
      } else {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '👻【赤羽葉子のこわいはなし】対象の相手ライバーを選択',
          description: '相手のライバー1枚をパワー-2000＆行動・ブロック封じにします。',
          kind: 'pick_from_cards',
          cards: [...opp.field],
          canSkip: false,
          continuation: {
            type: 'pick_opp_field_effect',
            label: '赤羽葉子のこわいはなし',
            effectKind: 'kowai_hanashi',
          },
        });
      }
    },
  },
  'NJ-BP01-054': {
    playTargetScope: 'opp_field',
    onEvent(ctx, me, opp, _def, targetId) {
      const maxMyP = me.field.reduce(
        (m, c) => Math.max(m, ctx.getEffectivePower(me, c, false)),
        0,
      );
      const maxOppP = opp.field.reduce(
        (m, c) => Math.max(m, ctx.getEffectivePower(opp, c, true)),
        0,
      );
      const maxAll = Math.max(maxMyP, maxOppP);
      const cands = opp.field.filter(
        (c) => ctx.getEffectivePower(opp, c, true) < maxAll,
      );
      if (cands.length === 0) return;
      const target = targetId
        ? cands.find((c) => c.instanceId === targetId)
        : undefined;
      if (target) {
        opp.field = opp.field.filter((c) => c.instanceId !== target.instanceId);
        ctx.resetInstanceForLog(target);
        opp.log.push(target);
        ctx.addLog(
          `👻【憑依バトル】相手の【${getCardDef(target.cardId).name}】をログに送りました！`,
        );
      } else {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '👻【憑依バトル】ログに送る相手ライバーを選択',
          description:
            '場の最大パワー未満の相手ライバー1枚を選びログに送ります。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: false,
          continuation: {
            type: 'pick_opp_field_effect',
            label: '憑依バトル',
            effectKind: 'send_to_log',
          },
        });
      }
    },
  },
  'NJ-BP01-055': {
    onEvent(ctx, me, opp) {
      ctx.shuffleDeck(me.id);
      const milled = ctx.millTopCard(me.id);
      if (milled && ctx.state.winner === null) {
        const md = getCardDef(milled.cardId);
        if (md.type === 'liver' && md.name === '椎名唯華' && me.field.length < 5) {
          me.log = me.log.filter((c) => c.instanceId !== milled.instanceId);
          milled.orientation = 'vertical';
          milled.playedTurn = ctx.state.turn;
          me.field.push(milled);
          ctx.addLog(`👻【霊の導き】めくれた【椎名唯華】が無料登場！`);
          ctx.applyLiverOnPlay(me, opp, milled, md);
        } else if (md.type === 'event' && md.tags.includes('#ゲーマー')) {
          ctx.addLog(`👻【霊の導き】めくれた【${md.name}】を即発動！`);
          ctx.applyEventEffect(me, opp, md);
        }
      }
    },
  },
  'NJ-BP01-056': {
    onEvent(ctx, me) {
      const top3 = [];
      for (let i = 0; i < 3; i++) {
        const c = me.deck.pop();
        if (c) top3.push(c);
      }
      if (top3.length === 0) return;
      const eligibleIds =
        me.field.length < 5
          ? top3
              .filter((c) => {
                const d = getCardDef(c.cardId);
                return (
                  d.type === 'liver' &&
                  ctx.getDeckLevel(c) <= 3 &&
                  d.tags.includes('#勝負師')
                );
              })
              .map((c) => c.instanceId)
          : [];
      ctx.setPendingChoice({
        id: `choice-${ctx.state.nextLogId++}`,
        playerId: me.id,
        title: '🙏【勝負師の祈り】登場させるLv3以下の#勝負師ライバーを選択',
        description:
          'デッキの上から3枚を見て、Lv3以下の#勝負師を持つライバー1枚を登場させてもよい。残りを好きな順番でデッキの上か下に置きます。',
        kind: 'pick_from_cards',
        cards: top3,
        eligibleIds,
        canSkip: true,
        continuation: {
          type: 'optional_zone_pick',
          label: '勝負師の祈り',
          sourceZone: 'top3',
          actionKind: 'summon_vertical',
          returnRemainingTo: 'top_or_bottom',
        },
      });
    },
  },
  'NJ-BP01-057': {
    onEvent(ctx, me, opp) {
      ctx.revealOneColorCard(opp.id);
      if (ctx.state.winner === null && me.field.length < 5) {
        const cands = me.log.filter((c) => {
          const d = getCardDef(c.cardId);
          return d.type === 'liver' && d.level <= 2 && d.tags.includes('#オカルト');
        });
        if (cands.length > 0) {
          ctx.setPendingChoice({
            id: `choice-${ctx.state.nextLogId++}`,
            playerId: me.id,
            title: '👻【虹の怪異】ログのLv2以下#オカルトを登場させてもよい',
            description: '登場させるライバーを選ぶか、スキップできます。',
            kind: 'pick_from_cards',
            cards: cands,
            canSkip: true,
            continuation: {
              type: 'optional_zone_pick',
              label: '虹の怪異',
              sourceZone: 'log',
              actionKind: 'summon_vertical',
            },
          });
        }
      }
    },
  },
  'NJ-BP01-058': {
    playTargetScope: 'opp_field',
    onEvent(ctx, me, opp, _def, targetId) {
      const cands1 = opp.field.filter(
        (c) => ctx.getEffectivePower(opp, c, true) <= 6000,
      );
      const t1 = targetId
        ? cands1.find((c) => c.instanceId === targetId)
        : undefined;
      if (t1) {
        opp.field = opp.field.filter((c) => c.instanceId !== t1.instanceId);
        ctx.resetInstanceForLog(t1);
        opp.log.push(t1);
        ctx.addLog(`🔫【早撃ち】相手の【${getCardDef(t1.cardId).name}】をログに送りました！`);
      } else if (cands1.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '🔫【早撃ち】ログに送る相手ライバーを選択',
          description: 'パワー6000以下の相手ライバー1枚をログに送ります。',
          kind: 'pick_from_cards',
          cards: cands1,
          canSkip: false,
          continuation: {
            type: 'pick_opp_field_effect',
            label: '早撃ち',
            effectKind: 'send_to_log',
          },
        });
      }
      if (ctx.revealTop3SameLevel(me.id)) {
        const cands2 = opp.field.filter(
          (c) => ctx.getEffectivePower(opp, c, true) <= 6000,
        );
        if (cands2.length > 0) {
          ctx.setPendingChoice({
            id: `choice-${ctx.state.nextLogId++}`,
            playerId: me.id,
            title: '🔫【早撃ち】同Lv達成！追加でログに送る相手ライバーを選択',
            description: 'パワー6000以下の相手ライバーをもう1枚ログに送ります。',
            kind: 'pick_from_cards',
            cards: cands2,
            canSkip: false,
            continuation: {
              type: 'pick_opp_field_effect',
              label: '早撃ち（追加）',
              effectKind: 'send_to_log',
            },
          });
        }
      }
    },
  },
  'NJ-BP01-059': {
    onEvent(ctx, me, opp) {
      if (opp.field.length > 0) {
        const maxCnt = Math.min(3, opp.field.length);
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: `💥【必中必殺】ログに送る相手ライバーを選択（最大${maxCnt}枚）`,
          description: `相手のライバーを${maxCnt}枚まで選び、ログに送ります。`,
          kind: 'pick_multiple',
          cards: [...opp.field],
          maxSelect: maxCnt,
          minSelect: 0,
          canSkip: true,
          continuation: {
            type: 'pick_opp_field_effect',
            label: '必中必殺',
            effectKind: 'send_to_log',
          },
        });
      }
    },
  },
  'NJ-BP01-060': {
    hasActivateMain: true,
    activateLabel: '🏟️ 熱き勝負師たち発動',
    onActivateStage(ctx, me) {
      if (!me.stage) return 'ステージがありません。';
      const stg = me.stage;
      me.stage = null;
      ctx.resetInstanceForLog(stg);
      me.log.push(stg);
      if (ctx.revealTop3SameLevel(me.id) && me.field.length < 5) {
        const cands = me.hand.filter((c) => {
          const d = getCardDef(c.cardId);
          return d.type === 'liver' && d.level === 5 && d.tags.includes('#勝負師');
        });
        if (
          me.setArea &&
          getCardDef(me.setArea.cardId).type === 'liver' &&
          getCardDef(me.setArea.cardId).level === 5 &&
          getCardDef(me.setArea.cardId).tags.includes('#勝負師')
        ) {
          cands.push(me.setArea);
        }
        if (cands.length > 0) {
          ctx.setPendingChoice({
            id: `choice-${ctx.state.nextLogId++}`,
            playerId: me.id,
            title: '🎲【熱き勝負師たち】手札かセットエリアのLv5 #勝負師をヨコで登場させてもよい',
            description: '同Lv達成！登場させるライバーを選ぶか、スキップできます。',
            kind: 'pick_from_cards',
            cards: cands,
            canSkip: true,
            continuation: {
              type: 'optional_zone_pick',
              label: '熱き勝負師たち',
              sourceZone: 'hand_or_set',
              actionKind: 'summon_horizontal',
            },
          });
        }
      }
      return null;
    },
  },

  // ================= コメット (皇れお / #学園) =================
  'NJ-BP01-061': {
    hasActivateMain: true,
    activateLabel: '📺 皇れおCH (手札1枚→相手カラー表)',
    onActivateChannel(ctx, me) {
      if (me.hand.length === 0) return 'コストにする手札がありません。';
      ctx.setPendingChoice({
        id: `choice-${ctx.state.nextLogId++}`,
        playerId: me.id,
        title: '📺【皇れおチャンネル】ログに置く手札を1枚選択',
        description:
          '手札から1枚を選びログに置くと、相手のカラーカード1枚を表にします。',
        kind: 'pick_from_hand',
        cards: [...me.hand],
        canSkip: true,
        continuation: {
          type: 'discard_hand_for_effect',
          label: '皇れおチャンネル',
          effectKind: 'reo_ch_reveal_color',
          sourceInstanceId: '',
        },
      });
      return null;
    },
    onTrigger(ctx, owner) {
      const inf = owner.log.find((c) => getCardDef(c.cardId).name === '学園の保健室');
      if (inf) {
        owner.log = owner.log.filter((c) => c.instanceId !== inf.instanceId);
        if (owner.stage) {
          ctx.resetInstanceForLog(owner.stage);
          owner.log.push(owner.stage);
        }
        inf.orientation = 'vertical';
        owner.stage = inf;
        ctx.addLog(`トリガー効果でログから【学園の保健室】を設置！`);
      }
    },
  },
  'NJ-BP01-073': {
    onPlay(ctx, me) {
      const inf = me.deck.find((c) => getCardDef(c.cardId).name === '学園の保健室');
      if (inf) {
        me.deck = me.deck.filter((c) => c.instanceId !== inf.instanceId);
        me.hand.push(inf);
        ctx.setReveal(
          `👁️ ${me.name} が【皇れお】で公開し手札に加えたカード`,
          [inf.cardId],
        );
        ctx.addLog(`【皇れお登場時】デッキから【学園の保健室】を公開し手札に加えました！`);
      }
      ctx.shuffleDeck(me.id);
    },
  },
  'NJ-BP01-074': {
    onPlay(ctx, me, _opp, card) {
      const names = new Set(
        me.log
          .filter((c) => getCardDef(c.cardId).type === 'liver')
          .map((c) => getCardDef(c.cardId).name),
      );
      if (names.has('篠宮ゆの') && names.has('城瀬いすみ') && names.has('花籠つばさ')) {
        card.allColorsThisTurn = true;
        ctx.addLog(`🌈【皇れお】#学園メンバー集結！このターン全7色獲得！`);
      }
    },
  },
  'NJ-BP01-087': {
    playTargetScope: 'my_field',
    onEvent(ctx, me, _opp, _def, targetId) {
      const cands = me.field.filter((c) =>
        getCardDef(c.cardId).tags.includes('#学園'),
      );
      if (cands.length === 0) return;
      const target = targetId
        ? cands.find((c) => c.instanceId === targetId)
        : undefined;
      if (target) {
        target.allColorsThisTurn = true;
        ctx.addLog(
          `🌈【学園の校章】【${getCardDef(target.cardId).name}】はこのターンすべての色を得ました！`,
        );
      } else {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '🌈【学園の校章】すべての色を得る#学園ライバーを選択',
          description: '自分の#学園ライバー1枚を選び、このターン中すべての色を得ます。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: false,
          continuation: {
            type: 'pick_field_effect',
            label: '学園の校章',
            effectKind: 'grant_all_colors',
          },
        });
      }
    },
  },

  // ================= ステラ (石神のぞみ / #特異性) =================
  'NJ-BP01-091': {
    onTrigger(ctx, owner) {
      if (owner.field.length >= 5) return;
      const cands = owner.log.filter((c) => {
        const d = getCardDef(c.cardId);
        return d.type === 'liver' && d.level <= 2 && d.tags.includes('#特異性');
      });
      if (cands.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: owner.id,
          title: '⚡【石神のぞみトリガー】ログのLv2以下#特異性をヨコで登場させてもよい',
          description: '登場させるライバーを選ぶか、スキップできます。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: true,
          continuation: {
            type: 'optional_zone_pick',
            label: '石神のぞみトリガー',
            sourceZone: 'log',
            actionKind: 'summon_horizontal',
          },
        });
      }
    },
  },
  'NJ-BP01-099': {
    onPlay(ctx, _me, opp, card, def) {
      const res = ctx.revealOneColorCard(opp.id);
      if (res && def.colors.includes(res.colorCard.color)) {
        card.powerModifier += 3000;
        ctx.addLog(`【石神のぞみLv5】色一致！このターン中パワー +3000！`);
      }
    },
  },
  'NJ-BP01-102': {
    playTargetScope: 'opp_field',
    onPlay(ctx, me, opp, card, _def, targetId) {
      const others = me.field.filter(
        (c) =>
          c.instanceId !== card.instanceId &&
          getCardDef(c.cardId).tags.includes('#特異性'),
      );
      const hasOppLv1 = opp.field.some((c) => getCardDef(c.cardId).level <= 1);
      if (others.length > 0 && hasOppLv1) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '【倉持めると】他の#特異性ライバー1枚をログに置いてもよい',
          description:
            'ログに置く味方を選ぶと相手のLv1以下ライバー1枚を手札に戻します。スキップも可能です。',
          kind: 'pick_from_cards',
          cards: others,
          canSkip: true,
          continuation: {
            type: 'sacrifice_field_for_effect',
            label: '倉持めると',
            effectKind: 'bounce_opp_lv1',
            targetInstanceId: targetId,
          },
        });
      }
    },
  },
  'NJ-BP01-104': {
    onPlay(ctx, me, _opp, card) {
      if (me.hand.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '【倉持めるとSR】手札1枚をログに置いてタテ＆パワー+2000にしますか？',
          description: 'ログに置く手札1枚を選ぶか、発動しない（スキップ）を選べます。',
          kind: 'pick_from_hand',
          cards: [...me.hand],
          canSkip: true,
          continuation: {
            type: 'discard_hand_for_effect',
            label: '倉持めるとSR',
            effectKind: 'stand_and_boost_2000',
            sourceInstanceId: card.instanceId,
          },
        });
      }
    },
  },
  'NJ-BP01-105': {
    onPlay(ctx, me) {
      ctx.drawCards(me.id, 1);
      if (ctx.state.winner === null && me.hand.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '🃏【獅子堂あかり】デッキの上に置く手札を1枚選択',
          description: '1枚ドローしました。手札から1枚を選び、デッキの一番上に置きます。',
          kind: 'pick_from_hand',
          cards: [...me.hand],
          canSkip: false,
          continuation: { type: 'put_hand_to_top', label: '獅子堂あかり' },
        });
      }
    },
  },
  'NJ-BP01-119': {
    hasActivateMain: true,
    activateLabel: '🏟️ 掴み取るためのステージ',
    onActivateStage(ctx, me) {
      me.stageUsedThisTurn = true;
      const top3 = [];
      for (let i = 0; i < 3; i++) {
        const c = me.deck.pop();
        if (c) top3.push(c);
      }
      if (top3.length === 0) return null;
      const eligibleIds = top3
        .filter((c) => getCardDef(c.cardId).tags.includes('#特異性'))
        .map((c) => c.instanceId);
      ctx.setPendingChoice({
        id: `choice-${ctx.state.nextLogId++}`,
        playerId: me.id,
        title: '🏟️【掴み取るためのステージ】手札に加える#特異性カードを選択',
        description:
          'デッキの上から3枚を見て、#特異性を持つカード1枚までを公開して手札に加え、残りを好きな順番でデッキの上に置きます。その後、手札1枚をデッキの上に置きます。',
        kind: 'pick_from_cards',
        cards: top3,
        eligibleIds,
        canSkip: true,
        continuation: {
          type: 'search_top_to_hand',
          label: '掴み取るためのステージ',
          returnTo: 'top',
          revealPicked: true,
          thenPutHandToTop: true,
        },
      });
      return null;
    },
  },
  // ================= 追加収録カード (BP01 未収録分) =================
  'NJ-BP01-040': {
    onPlay(ctx, me, _opp, card) {
      if (me.log.length >= 20) {
        ctx.addLog(`🩸【葛葉】ログ20枚以上！相手の裏のカラーカードにSPコール！`);
        ctx.spCallHiddenColor(me, card);
      }
    },
  },
  'NJ-BP01-046': {
    onStand(ctx, owner, _opp, card) {
      ctx.setPendingChoice({
        id: `choice-${ctx.state.nextLogId++}`,
        playerId: owner.id,
        title: '🏃【早瀬走】ログに置いてドロー＆登場を発動しますか？',
        description:
          'このカードをログに置くことで、1枚ドローし、同じ#を持つ手札のLv5以下のライバー1枚までを登場させられます。',
        kind: 'confirm',
        cards: [card],
        canSkip: true,
        continuation: {
          type: 'confirm_optional',
          label: '早瀬走',
          effectKind: 'hayase_stand_summon',
          sourceInstanceId: card.instanceId,
        },
      });
    },
  },
  'NJ-BP01-049': {
    onPlay(ctx, me) {
      const top3 = [];
      for (let i = 0; i < 3; i++) {
        const c = me.deck.pop();
        if (c) top3.push(c);
      }
      if (top3.length === 0) return;
      if (top3.length === 1) {
        me.hand.push(top3[0]!);
        ctx.addLog(`【社築】デッキ上1枚を手札に加えました。`);
        return;
      }
      ctx.setPendingChoice({
        id: `choice-${ctx.state.nextLogId++}`,
        playerId: me.id,
        title: '💻【社築】手札に加えるカードを1枚選択',
        description:
          'デッキの上から3枚を見て、1枚を手札に加え、1枚をログに置き、残りをデッキの上に置きます。',
        kind: 'pick_from_cards',
        cards: top3,
        canSkip: false,
        continuation: {
          type: 'optional_zone_pick',
          label: '社築',
          sourceZone: 'top3',
          actionKind: 'yashiro_pick_hand',
        },
      });
    },
  },
  'NJ-BP01-050': {
    onPlay(ctx, me, opp, _card, def) {
      const revealed = ctx.revealOneColorCard(opp.id);
      if (
        revealed &&
        revealed.wasFaceDown &&
        def.colors.includes(revealed.colorCard.color) &&
        ctx.state.winner === null
      ) {
        const top2 = [];
        for (let i = 0; i < 2; i++) {
          const c = me.deck.pop();
          if (c) top2.push(c);
        }
        if (top2.length === 1) {
          me.hand.push(top2[0]!);
          ctx.addLog(`💻【社築】色一致！デッキ上1枚を手札に加えました。`);
        } else if (top2.length >= 2) {
          ctx.setPendingChoice({
            id: `choice-${ctx.state.nextLogId++}`,
            playerId: me.id,
            title: '💻【社築】手札に加えるカードを1枚選択',
            description:
              '表にしたカラーカードが一致！デッキの上から2枚を見て、1枚を手札に加え、残りをデッキの上に置きます。',
            kind: 'pick_from_cards',
            cards: top2,
            canSkip: false,
            continuation: {
              type: 'search_top_to_hand',
              label: '社築',
              returnTo: 'top',
              revealPicked: false,
            },
          });
        }
      }
    },
  },
  'NJ-BP01-062': {
    hasActivateMain: true,
    activateLabel: '📺 リゼCH (セット入替)',
    onActivateChannel(ctx, me) {
      if (!me.setArea) {
        return 'セットエリアにカードがありません。';
      }
      const returned = me.setArea;
      me.setArea = null;
      ctx.resetInstanceForLog(returned);
      me.hand.push(returned);
      me.channelUsedThisTurn = true;
      ctx.addLog(`📺【リゼ・ヘルエスタチャンネル】セットエリアのカードを手札に戻しました。`);
      ctx.setPendingChoice({
        id: `choice-${ctx.state.nextLogId++}`,
        playerId: me.id,
        title: '📺【リゼ・ヘルエスタチャンネル】セットエリアに置く手札を1枚選択',
        description: '手札から1枚を選び、セットエリアに置きます。',
        kind: 'pick_from_hand',
        cards: [...me.hand],
        canSkip: false,
        continuation: {
          type: 'optional_zone_pick',
          label: 'リゼ・ヘルエスタチャンネル',
          sourceZone: 'hand',
          actionKind: 'put_to_set',
        },
      });
      return null;
    },
    onTrigger(ctx, owner) {
      const cands = owner.log.filter((c) => {
        const d = getCardDef(c.cardId);
        return (
          d.type === 'liver' &&
          d.name === 'リゼ・ヘルエスタ' &&
          (d.level === 4 || d.level === 5)
        );
      });
      if (cands.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: owner.id,
          title: '⚡【リゼ・ヘルエスタトリガー】セットエリアに置くカードを選択（任意）',
          description:
            'ログのLv4かLv5の「リゼ・ヘルエスタ」のライバー1枚をセットエリアに置けます。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: true,
          continuation: {
            type: 'optional_zone_pick',
            label: 'リゼ・ヘルエスタトリガー',
            sourceZone: 'log',
            actionKind: 'put_to_set',
          },
        });
      }
    },
  },
  'NJ-BP01-063': {
    onStand(ctx, owner) {
      ctx.lookTop3ToSet(owner, '卯月コウ');
    },
  },
  'NJ-BP01-066': {
    onStand(ctx, owner) {
      const drawn = ctx.drawCards(owner.id, 1);
      if (drawn > 0) {
        ctx.addLog(`🐼【笹木咲】タテになった時効果で1枚ドロー！`);
      }
    },
  },
  'NJ-BP01-079': {
    onPlay(ctx, me) {
      ctx.searchTop3ToHand(
        me,
        (d) => d.type === 'event' || (d.type === 'liver' && d.name === '卯月コウ'),
        '魔界ノりりむ',
      );
    },
  },
  'NJ-BP01-086': {
    onEvent(ctx, me) {
      const hasPartner = me.field.some((c) => {
        const name = getCardDef(c.cardId).name;
        return name === '卯月コウ' || name === '魔界ノりりむ';
      });
      if (hasPartner) {
        ctx.lookTop3ToSet(me, '一休み');
      } else {
        ctx.addLog(`【一休み】場に「卯月コウ」か「魔界ノりりむ」がいないため不発でした。`);
      }
    },
  },
  'NJ-BP01-088': {
    onEvent(ctx, me) {
      const canSummon =
        me.setArea !== null &&
        me.field.length < 5 &&
        (() => {
          const sDef = getCardDef(me.setArea!.cardId);
          return (
            sDef.type === 'liver' &&
            sDef.level <= 5 &&
            sDef.tags.includes('#カーニバル')
          );
        })();
      if (canSummon) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '👑【皇女の威光】セットエリアのライバーを登場させますか？',
          description:
            'セットエリアのLv5以下の#カーニバルライバーを登場させられます。その後、相手に自分のカラーカード1枚を表にさせます。',
          kind: 'confirm',
          cards: [me.setArea!],
          canSkip: true,
          continuation: {
            type: 'confirm_optional',
            label: '皇女の威光',
            effectKind: 'princess_majesty',
            sourceInstanceId: me.setArea!.instanceId,
          },
        });
      } else {
        ctx.revealOneColorCard(me.id);
      }
    },
  },
  'NJ-BP01-090': {
    hasActivateMain: true,
    activateLabel: '🏟️ Rainy Day (下置き＆蘇生)',
    onActivateStage(ctx, me) {
      if (!me.stage) return 'ステージがありません。';
      const top = me.deck.pop();
      if (!top) {
        ctx.checkDeckOut(me.id);
        return null;
      }
      me.stageUsedThisTurn = true;
      me.stage.underCards.push(top);
      ctx.addLog(
        `🏟️【Rainy Day】デッキの上から1枚を下に置きました（現在 ${me.stage.underCards.length} 枚）。`,
      );
      if (me.stage.underCards.length >= 3) {
        const stg = me.stage;
        const under = [...stg.underCards];
        stg.underCards = [];
        me.stage = null;
        ctx.resetInstanceForLog(stg);
        const allReturn = [stg, ...under];
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '🏟️【Rainy Day】デッキ下に戻す順番を選択',
          description:
            'Rainy Day と下のカード計4枚を好きな順番でデッキの下に置き、ログのLv4以下の「リゼ・ヘルエスタ」1枚を登場させます。',
          kind: 'order_cards',
          cards: allReturn,
          continuation: {
            type: 'order_to_deck',
            label: 'Rainy Day',
            position: 'bottom',
            thenSummonLogLizeLv4: true,
          },
        });
      }
      return null;
    },
  },
  // ================= BP01 追加6枚 (夜見れな / 手品の準備 / 大敗 / マジックステージ / おせき班 / さくゆい) =================
  'NJ-BP01-092': {
    hasActivateMain: true,
    activateLabel: '🎩 夜見CH (進化マジック)',
    activateTargetScope: 'my_field',
    onActivateChannel(ctx, me, opp, targetId) {
      const yorumiCands = me.field.filter(
        (c) => getCardDef(c.cardId).name === '夜見れな',
      );
      if (yorumiCands.length === 0) {
        return 'フィールドに「夜見れな」のライバーがいません。';
      }
      const chosen =
        (targetId ? yorumiCands.find((c) => c.instanceId === targetId) : undefined) ??
        yorumiCands[0]!;
      const chosenDef = getCardDef(chosen.cardId);

      me.channelUsedThisTurn = true;
      me.field = me.field.filter((c) => c.instanceId !== chosen.instanceId);
      ctx.resetInstanceForLog(chosen);
      me.deck.push(chosen);
      ctx.addLog(`🎩【夜見れなチャンネル】【${chosenDef.name}】(Lv.${chosenDef.level})をデッキの下に置きました。`);

      const milled = ctx.millTopCard(me.id);
      if (milled) {
        const mDef = getCardDef(milled.cardId);
        if (
          mDef.type === 'liver' &&
          mDef.level === chosenDef.level + 1 &&
          ctx.hasSharedTag(chosenDef, mDef) &&
          me.field.length < 5
        ) {
          const logIdx = me.log.findIndex((c) => c.instanceId === milled.instanceId);
          if (logIdx >= 0) me.log.splice(logIdx, 1);
          ctx.resetInstanceForLog(milled);
          milled.orientation = 'vertical';
          me.field.push(milled);
          ctx.addLog(`✨【夜見れなチャンネル】Lv+1の【${mDef.name}】(Lv.${mDef.level})を登場！`);
          ctx.applyLiverOnPlay(me, opp, milled, mDef);
        }
      }
      return null;
    },
    onTrigger(ctx, owner, opp) {
      if (opp.field.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: owner.id,
          title: '⚡【夜見れなトリガー】カラーコール不可にする相手ライバーを選択',
          description: '相手のライバー1枚を選び、このターン中カラーコール不可にします。',
          kind: 'pick_from_cards',
          cards: [...opp.field],
          canSkip: false,
          continuation: {
            type: 'pick_opp_field_effect',
            label: '夜見れなトリガー',
            effectKind: 'cant_color_call',
          },
        });
      }
    },
  },
  'NJ-BP01-110': {
    onPlay(ctx, me) {
      const top5: typeof me.deck = [];
      for (let i = 0; i < 5; i++) {
        const c = me.deck.pop();
        if (!c) break;
        top5.push(c);
      }
      if (top5.length === 0) return;
      ctx.setPendingChoice({
        id: `choice-${ctx.state.nextLogId++}`,
        playerId: me.id,
        title: `🍃【葉山舞鈴】デッキ上${top5.length}枚を並び替え`,
        description: '好きな順番に並び替え、デッキの上か下に置きます。',
        kind: 'order_cards',
        cards: top5,
        canSkip: false,
        continuation: {
          type: 'order_to_deck',
          label: '葉山舞鈴',
          position: 'top_or_bottom',
        },
      });
    },
  },
  'NJ-BP01-112': {
    onPlay(ctx, me) {
      const top3: typeof me.deck = [];
      for (let i = 0; i < 3; i++) {
        const c = me.deck.pop();
        if (!c) break;
        top3.push(c);
      }
      if (top3.length === 0) return;
      ctx.setPendingChoice({
        id: `choice-${ctx.state.nextLogId++}`,
        playerId: me.id,
        title: '🔮【魔使マオ】手札に加えるカードを1枚選択',
        description:
          'デッキ上3枚から1枚を手札に加え、1枚をデッキの上に置き、残りをデッキの下に置きます。',
        kind: 'pick_from_cards',
        cards: top3,
        canSkip: false,
        continuation: {
          type: 'declarative_pick',
          label: '魔使マオ',
          sourceZone: 'deck',
          topCards: top3,
          action: {
            type: 'split_top_deck',
            count: 3,
            handCount: 1,
            secondDest: 'top',
            restDest: 'bottom',
          },
        },
      });
    },
  },
  'NJ-BP01-117': {
    onEvent(ctx, me) {
      const drawn = ctx.drawCards(me.id, 3);
      ctx.addLog(`🎩【手品の準備】${drawn}枚ドローしました！`);
      if (me.hand.length === 0) return;
      const pickCount = Math.min(3, me.hand.length);
      ctx.setPendingChoice({
        id: `choice-${ctx.state.nextLogId++}`,
        playerId: me.id,
        title: `🎩【手品の準備】デッキに戻す手札を${pickCount}枚選択`,
        description: `手札から${pickCount}枚を選び、好きな順番でデッキの上か下に置きます。`,
        kind: 'pick_multiple',
        cards: [...me.hand],
        canSkip: false,
        minSelect: pickCount,
        maxSelect: pickCount,
        continuation: {
          type: 'discard_hand_for_effect',
          label: '手品の準備',
          effectKind: 'magic_prep_order3',
          sourceInstanceId: '',
        },
      });
    },
  },
  'NJ-BP01-118': {
    onEvent(ctx, me) {
      const cands = me.hand.filter((c) => getCardDef(c.cardId).level <= 3);
      if (cands.length === 0) {
        ctx.addLog('🎲【大敗】手札にLv3以下のカードがありませんでした。');
        return;
      }
      ctx.setPendingChoice({
        id: `choice-${ctx.state.nextLogId++}`,
        playerId: me.id,
        title: '🎲【大敗】ログに置くLv3以下の手札を1枚選択（任意）',
        description:
          '手札のLv3以下1枚をログに置くと、同じLvの相手ライバーすべてを手札に戻します。',
        kind: 'pick_from_hand',
        cards: [...me.hand],
        eligibleIds: cands.map((c) => c.instanceId),
        canSkip: true,
        continuation: {
          type: 'discard_hand_for_effect',
          label: '大敗',
          effectKind: 'taihai_bounce',
          sourceInstanceId: '',
        },
      });
    },
  },
  'NJ-BP01-120': {
    hasActivateMain: true,
    activateLabel: '🎪 マジックステージ (1ドロー＆トップ置き)',
    onActivateStage(ctx, me) {
      me.stageUsedThisTurn = true;
      const drawn = ctx.drawCards(me.id, 1);
      ctx.addLog(`🎪【マジックステージ】${drawn}枚ドローしました！`);
      if (me.hand.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: me.id,
          title: '🎪【マジックステージ】デッキの上に置く手札を1枚選択',
          description: '手札から1枚を選び、デッキの一番上に置きます。',
          kind: 'pick_from_hand',
          cards: [...me.hand],
          canSkip: false,
          continuation: {
            type: 'put_hand_to_top',
            label: 'マジックステージ',
          },
        });
      }
      return null;
    },
  },
  'NJ-BP01-121': {
    onTrigger(ctx, owner, opp) {
      const cands = opp.field.filter(
        (c) => !getCardDef(c.cardId).colors.includes('orange'),
      );
      if (cands.length > 0) {
        ctx.setPendingChoice({
          id: `choice-${ctx.state.nextLogId++}`,
          playerId: owner.id,
          title: '⚡【おせき班トリガー】攻撃＆カラーコール不可にする相手ライバーを選択',
          description: '相手のO(オレンジ)を持たないライバー1枚を選び、攻撃とカラーコール不可にします。',
          kind: 'pick_from_cards',
          cards: cands,
          canSkip: false,
          continuation: {
            type: 'pick_opp_field_effect',
            label: 'おせき班トリガー',
            effectKind: 'cant_attack_and_cc',
          },
        });
      }
    },
  },
  'NJ-BP01-122': {
    onTrigger(ctx, owner, opp) {
      ctx.shuffleDeck(owner.id);
      const milled = ctx.millTopCard(owner.id);
      if (milled) {
        const d = getCardDef(milled.cardId);
        if (d.type === 'event' && d.tags.includes('#ゲーマー')) {
          ctx.addLog(`🎮【さくゆいトリガー】めくったイベント【${d.name}】を自動発動！`);
          ctx.applyEventEffect(owner, opp, d);
        }
      }
    },
  },
};

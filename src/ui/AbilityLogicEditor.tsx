import { useState } from 'react';
import type {
  AbilityCost,
  CardAbility,
  CardFilterExpr,
  CardFilterLeaf,
  CardZone,
  CompareOp,
  ConditionExpr,
  ConditionLeaf,
  EffectAction,
  UnderCardTarget,
} from '../engine/cardAbilities.ts';
import { COLOR_LABELS, SEVEN_COLORS, type SevenColor } from '../engine/types.ts';

const COMPARE_OPS: CompareOp[] = ['>=', '<=', '==', '>', '<'];

const ZONE_LABELS: Record<CardZone, string> = {
  field: 'フィールド',
  hand: '手札',
  log: 'ログ',
  deck: 'デッキ',
  set_area: 'セットエリア',
};

const ACTION_TYPE_LABELS: Record<EffectAction['type'], string> = {
  draw: 'ドロー',
  draw_to_hand_size: '手札がN枚になるよう引く',
  stack_under_and_trigger: 'カードの下に置く＆達成時発動',
  mill: 'デッキ上をログへ',
  reveal_color: 'カラーカードを表に',
  search_top_to_hand: 'デッキ上N枚からサーチ',
  search_top_summon: 'デッキ上N枚からライバー登場',
  search_deck_to_hand: 'デッキ全体からサーチ',
  power_mod: 'パワー増減 (+/-)',
  power_mod_conditional: '条件付きパワー強化 (+3000/+5000等)',
  set_orientation: 'タテ/ヨコ変更',
  freeze: '次ターンタテ不可 (フリーズ)',
  cant_color_call: 'カラーコール不可',
  cant_attack: '攻撃不可',
  cant_block: 'ブロッカー発動不可',
  grant_all_colors: 'すべての色を得る',
  sp_call_hidden: '裏カラーへSPコール',
  send_to_log: 'ログに置く (除去)',
  return_to_hand: '手札に戻す (バウンス)',
  summon_from_zone: 'ゾーンからライバー登場',
  play_stage_from_zone: 'ゾーンからステージ登場',
  play_event_from_log: 'ログからイベント発動',
  place_in_set_area: 'セットエリアに置く',
  return_set_to_hand: 'セットエリアを手札に戻す',
  recycle_log_to_hand: 'ログから手札へ回収',
  reveal_top_and_branch: 'デッキ上公開＆条件分岐',
  play_revealed_event: '公開したイベントを発動',
  cancel_battle: '割り込み：バトル中止',
  cancel_attack: '割り込み：攻撃中止',
  cancel_color_call: '割り込み：カラーコール中止',
  conditional_branch: '条件分岐 (if / else)',
  send_to_set_area: '場のライバーをセットエリアへ',
  reorder_top_deck: 'デッキ上N枚を並び替え',
  split_top_deck: 'デッキ上N枚を手札・ログ・デッキへ振分',
  reveal_color_and_branch: 'カラー表＆色一致分岐',
  cost_value_override: '常在：コストN枚分として扱う',
  deck_level_override: '常在：デッキでLvNとして扱う',
  revive_lost_liver: 'バトル敗北時：敗北ライバー復活',
  stack_lost_liver_under: 'バトル敗北時：下に置く＆達成時発動',
};

const ACTION_TYPES = Object.keys(ACTION_TYPE_LABELS) as EffectAction['type'][];

function createDefaultFilterLeaf(field: CardFilterLeaf['field'] = 'tag'): CardFilterLeaf {
  switch (field) {
    case 'owner':
      return { field: 'owner', value: 'self' };
    case 'zone':
      return { field: 'zone', value: 'field' };
    case 'type':
      return { field: 'type', value: 'liver' };
    case 'tag':
      return { field: 'tag', value: '#弾丸' };
    case 'name':
      return { field: 'name', value: '' };
    case 'level':
      return { field: 'level', op: '<=', value: 2 };
    case 'power':
      return { field: 'power', op: '<=', value: 6000 };
    case 'orientation':
      return { field: 'orientation', value: 'horizontal' };
    case 'color':
      return { field: 'color', value: 'red' };
    case 'is_self':
      return { field: 'is_self', value: false };
    case 'same_tag_as_self':
      return { field: 'same_tag_as_self', value: true };
  }
}

function createDefaultConditionLeaf(kind: ConditionLeaf['kind'] = 'niji_area_count'): ConditionLeaf {
  switch (kind) {
    case 'niji_area_count':
      return { kind: 'niji_area_count', owner: 'self', op: '>=', value: 5 };
    case 'hand_count':
      return { kind: 'hand_count', owner: 'self', op: '<=', value: 3 };
    case 'field_count':
      return { kind: 'field_count', owner: 'self', op: '>=', value: 2 };
    case 'log_count':
      return { kind: 'log_count', owner: 'self', op: '>=', value: 5 };
    case 'face_up_color_count':
      return { kind: 'face_up_color_count', owner: 'opp', op: '>=', value: 3 };
    case 'all_colors_face_up':
      return { kind: 'all_colors_face_up', owner: 'opp' };
    case 'has_set_card':
      return { kind: 'has_set_card', owner: 'opp' };
    case 'under_card_count':
      return {
        kind: 'under_card_count',
        owner: 'self',
        target: 'self',
        op: '>=',
        value: 3,
      };
    case 'exists_card':
      return {
        kind: 'exists_card',
        filter: {
          logic: 'AND',
          children: [
            { field: 'owner', value: 'self' },
            { field: 'zone', value: 'field' },
            { field: 'type', value: 'liver' },
          ],
        },
      };
  }
}

function createDefaultAction(type: EffectAction['type']): EffectAction {
  switch (type) {
    case 'draw':
      return { type: 'draw', target: 'self', count: 1 };
    case 'draw_to_hand_size':
      return { type: 'draw_to_hand_size', target: 'self', handSize: 5 };
    case 'stack_under_and_trigger':
      return {
        type: 'stack_under_and_trigger',
        source: 'deck_top',
        destination: 'self',
        count: 1,
        threshold: 3,
        onReachClearTo: 'deck_bottom',
        includeSelfOnClear: true,
        thenActions: [],
      };
    case 'mill':
      return { type: 'mill', target: 'self', count: 2 };
    case 'reveal_color':
      return { type: 'reveal_color', target: 'opp', count: 1 };
    case 'search_top_to_hand':
      return { type: 'search_top_to_hand', count: 3, upTo: true };
    case 'search_top_summon':
      return { type: 'search_top_summon', count: 3, orientation: 'horizontal', upTo: true };
    case 'search_deck_to_hand':
      return { type: 'search_deck_to_hand', upTo: true };
    case 'power_mod':
      return { type: 'power_mod', amount: 3000, scope: 'pick_one', count: 1, upTo: false };
    case 'power_mod_conditional':
      return { type: 'power_mod_conditional', amount: 3000, basePowerThreshold: 7000, altAmount: 5000 };
    case 'set_orientation':
      return { type: 'set_orientation', orientation: 'vertical', scope: 'pick_one' };
    case 'freeze':
      return { type: 'freeze', scope: 'pick_one' };
    case 'cant_color_call':
      return { type: 'cant_color_call', scope: 'pick_one' };
    case 'cant_attack':
      return { type: 'cant_attack', scope: 'pick_one' };
    case 'cant_block':
      return { type: 'cant_block', scope: 'pick_one' };
    case 'grant_all_colors':
      return { type: 'grant_all_colors', scope: 'self' };
    case 'sp_call_hidden':
      return { type: 'sp_call_hidden' };
    case 'send_to_log':
      return { type: 'send_to_log', scope: 'pick_one' };
    case 'return_to_hand':
      return { type: 'return_to_hand', scope: 'pick_one' };
    case 'summon_from_zone':
      return { type: 'summon_from_zone', zone: 'hand', orientation: 'vertical', optional: true };
    case 'play_stage_from_zone':
      return { type: 'play_stage_from_zone', zone: 'hand', optional: true };
    case 'play_event_from_log':
      return { type: 'play_event_from_log', optional: true };
    case 'place_in_set_area':
      return { type: 'place_in_set_area', zone: 'hand', optional: true };
    case 'return_set_to_hand':
      return { type: 'return_set_to_hand' };
    case 'recycle_log_to_hand':
      return { type: 'recycle_log_to_hand', optional: true };
    case 'reveal_top_and_branch':
      return {
        type: 'reveal_top_and_branch',
        count: 3,
        returnTo: 'bottom',
        check: 'all_same_level',
        thenActions: [{ type: 'reveal_color', target: 'opp', count: 1 }],
      };
    case 'play_revealed_event':
      return { type: 'play_revealed_event' };
    case 'cancel_battle':
      return { type: 'cancel_battle', requireSelfHorizontal: true };
    case 'cancel_attack':
      return { type: 'cancel_attack', requireSelfHorizontal: false };
    case 'cancel_color_call':
      return { type: 'cancel_color_call', requireSelfHorizontal: true };
    case 'conditional_branch':
      return {
        type: 'conditional_branch',
        condition: { kind: 'niji_area_count', owner: 'self', op: '>=', value: 5 },
        thenActions: [{ type: 'draw', target: 'self', count: 2 }],
        elseActions: [{ type: 'draw', target: 'self', count: 1 }],
      };
    case 'send_to_set_area':
      return { type: 'send_to_set_area', scope: 'pick_one', count: 1, upTo: false };
    case 'reorder_top_deck':
      return { type: 'reorder_top_deck', count: 5, position: 'top_or_bottom' };
    case 'split_top_deck':
      return {
        type: 'split_top_deck',
        count: 3,
        handCount: 1,
        secondDest: 'log',
        restDest: 'top',
      };
    case 'reveal_color_and_branch':
      return {
        type: 'reveal_color_and_branch',
        target: 'opp',
        matchMode: 'self_colors',
        thenActions: [{ type: 'draw', target: 'self', count: 1 }],
      };
    case 'cost_value_override':
      return {
        type: 'cost_value_override',
        value: 2,
        playingCardFilter: {
          logic: 'AND',
          children: [
            { field: 'type', value: 'event' },
            { field: 'same_tag_as_self', value: true },
          ],
        },
      };
    case 'deck_level_override':
      return { type: 'deck_level_override', level: 3 };
    case 'revive_lost_liver':
      return {
        type: 'revive_lost_liver',
        orientation: 'horizontal',
        opponentTurnOnly: true,
      };
    case 'stack_lost_liver_under':
      return {
        type: 'stack_lost_liver_under',
        destination: 'stage',
        opponentTurnOnly: true,
        threshold: 3,
        onReachClearTo: 'deck_bottom',
        thenActions: [],
      };
  }
}

/* ==================== CardFilterExpr 再帰エディタ ==================== */

interface CardFilterNodeProps {
  expr: CardFilterExpr;
  onChange: (next: CardFilterExpr) => void;
  onRemove?: () => void;
  depth?: number;
}

function CardFilterNode({
  expr,
  onChange,
  onRemove,
  depth = 0,
}: CardFilterNodeProps) {
  if ('logic' in expr) {
    if (expr.logic === 'NOT') {
      return (
        <div className="cm-expr-group cm-expr-not">
          <div className="cm-expr-group-head">
            <span className="cm-expr-badge not">NOT（〜以外）</span>
            {onRemove && (
              <button
                type="button"
                className="btn-danger cm-btn-xs"
                style={{ marginLeft: 'auto' }}
                onClick={onRemove}
              >
                削除
              </button>
            )}
          </div>
          <div className="cm-expr-children">
            <CardFilterNode
              expr={expr.child}
              onChange={(child) => onChange({ logic: 'NOT', child })}
              depth={depth + 1}
            />
          </div>
        </div>
      );
    }

    return (
      <div className={`cm-expr-group cm-expr-${expr.logic.toLowerCase()}`}>
        <div className="cm-expr-group-head">
          <select
            className="cm-select cm-select-sm"
            value={expr.logic}
            onChange={(e) =>
              onChange({
                logic: e.target.value as 'AND' | 'OR',
                children: expr.children,
              })
            }
          >
            <option value="AND">AND（すべて満たす）</option>
            <option value="OR">OR（いずれかを満たす）</option>
          </select>
          <button
            type="button"
            className="btn-secondary cm-btn-xs"
            onClick={() =>
              onChange({
                ...expr,
                children: [...expr.children, createDefaultFilterLeaf('tag')],
              })
            }
          >
            ＋条件
          </button>
          {depth < 2 && (
            <>
              <button
                type="button"
                className="btn-secondary cm-btn-xs"
                onClick={() =>
                  onChange({
                    ...expr,
                    children: [
                      ...expr.children,
                      {
                        logic: expr.logic === 'AND' ? 'OR' : 'AND',
                        children: [createDefaultFilterLeaf('level')],
                      },
                    ],
                  })
                }
              >
                ＋{expr.logic === 'AND' ? 'OR' : 'AND'}グループ
              </button>
              <button
                type="button"
                className="btn-secondary cm-btn-xs"
                onClick={() =>
                  onChange({
                    ...expr,
                    children: [
                      ...expr.children,
                      { logic: 'NOT', child: createDefaultFilterLeaf('name') },
                    ],
                  })
                }
              >
                ＋NOT
              </button>
            </>
          )}
          {onRemove && (
            <button
              type="button"
              className="btn-danger cm-btn-xs"
              style={{ marginLeft: 'auto' }}
              onClick={onRemove}
            >
              削除
            </button>
          )}
        </div>
        <div className="cm-expr-children">
          {expr.children.length === 0 ? (
            <div className="cm-expr-empty">条件なし（すべて一致）</div>
          ) : (
            expr.children.map((ch, idx) => (
              <CardFilterNode
                key={idx}
                expr={ch}
                depth={depth + 1}
                onChange={(nextChild) => {
                  const next = expr.children.map((c, i) =>
                    i === idx ? nextChild : c,
                  );
                  onChange({ ...expr, children: next });
                }}
                onRemove={() => {
                  const next = expr.children.filter((_, i) => i !== idx);
                  onChange({ ...expr, children: next });
                }}
              />
            ))
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="cm-expr-leaf">
      <select
        className="cm-select cm-select-sm"
        value={expr.field}
        onChange={(e) =>
          onChange(createDefaultFilterLeaf(e.target.value as CardFilterLeaf['field']))
        }
      >
        <option value="owner">所有者</option>
        <option value="zone">ゾーン</option>
        <option value="type">カード種別</option>
        <option value="tag">#タグ</option>
        <option value="name">カード名</option>
        <option value="level">レベル</option>
        <option value="power">パワー</option>
        <option value="orientation">向き (タテ/ヨコ)</option>
        <option value="color">カラー</option>
        <option value="is_self">このカード自身</option>
        <option value="same_tag_as_self">このカードと同じ#</option>
      </select>

      {expr.field === 'owner' && (
        <select
          className="cm-select cm-select-sm"
          value={expr.value}
          onChange={(e) =>
            onChange({ field: 'owner', value: e.target.value as 'self' | 'opp' })
          }
        >
          <option value="self">自分</option>
          <option value="opp">相手</option>
        </select>
      )}

      {expr.field === 'zone' && (
        <select
          className="cm-select cm-select-sm"
          value={expr.value}
          onChange={(e) =>
            onChange({ field: 'zone', value: e.target.value as CardZone })
          }
        >
          {(Object.keys(ZONE_LABELS) as CardZone[]).map((z) => (
            <option key={z} value={z}>
              {ZONE_LABELS[z]}
            </option>
          ))}
        </select>
      )}

      {expr.field === 'type' && (
        <select
          className="cm-select cm-select-sm"
          value={expr.value}
          onChange={(e) =>
            onChange({
              field: 'type',
              value: e.target.value as 'liver' | 'event' | 'stage' | 'channel',
            })
          }
        >
          <option value="liver">ライバー</option>
          <option value="event">イベント</option>
          <option value="stage">ステージ</option>
          <option value="channel">チャンネル</option>
        </select>
      )}

      {expr.field === 'tag' && (
        <input
          className="cm-input cm-input-inline"
          value={expr.value}
          placeholder="#弾丸"
          onChange={(e) => onChange({ field: 'tag', value: e.target.value })}
        />
      )}

      {expr.field === 'name' && (
        <input
          className="cm-input cm-input-inline"
          value={expr.value}
          placeholder="剣持刀也"
          onChange={(e) => onChange({ field: 'name', value: e.target.value })}
        />
      )}

      {(expr.field === 'level' || expr.field === 'power') && (
        <>
          <select
            className="cm-select cm-select-sm"
            value={expr.op}
            onChange={(e) =>
              onChange({ ...expr, op: e.target.value as CompareOp })
            }
          >
            {COMPARE_OPS.map((op) => (
              <option key={op} value={op}>
                {op}
              </option>
            ))}
          </select>
          <input
            type="number"
            className="cm-input cm-input-num"
            step={expr.field === 'power' ? 500 : 1}
            value={expr.value}
            onChange={(e) =>
              onChange({ ...expr, value: Number(e.target.value) || 0 })
            }
          />
        </>
      )}

      {expr.field === 'orientation' && (
        <select
          className="cm-select cm-select-sm"
          value={expr.value}
          onChange={(e) =>
            onChange({
              field: 'orientation',
              value: e.target.value as 'vertical' | 'horizontal',
            })
          }
        >
          <option value="vertical">タテ</option>
          <option value="horizontal">ヨコ</option>
        </select>
      )}

      {expr.field === 'color' && (
        <select
          className="cm-select cm-select-sm"
          value={expr.value}
          onChange={(e) =>
            onChange({ field: 'color', value: e.target.value as SevenColor })
          }
        >
          {SEVEN_COLORS.map((c) => (
            <option key={c} value={c}>
              {COLOR_LABELS[c]}
            </option>
          ))}
        </select>
      )}

      {expr.field === 'is_self' && (
        <select
          className="cm-select cm-select-sm"
          value={expr.value ? 'true' : 'false'}
          onChange={(e) =>
            onChange({ field: 'is_self', value: e.target.value === 'true' })
          }
        >
          <option value="true">自身である</option>
          <option value="false">自身以外</option>
        </select>
      )}

      {expr.field === 'same_tag_as_self' && (
        <select
          className="cm-select cm-select-sm"
          value={expr.value ? 'true' : 'false'}
          onChange={(e) =>
            onChange({
              field: 'same_tag_as_self',
              value: e.target.value === 'true',
            })
          }
        >
          <option value="true">同じ#を持つ</option>
          <option value="false">同じ#を持たない</option>
        </select>
      )}

      {onRemove && (
        <button
          type="button"
          className="btn-danger cm-btn-xs"
          style={{ marginLeft: 'auto' }}
          onClick={onRemove}
        >
          ×
        </button>
      )}
    </div>
  );
}

/* ==================== ConditionExpr 再帰エディタ ==================== */

interface ConditionNodeProps {
  expr: ConditionExpr;
  onChange: (next: ConditionExpr) => void;
  onRemove?: () => void;
  depth?: number;
}

function ConditionNode({
  expr,
  onChange,
  onRemove,
  depth = 0,
}: ConditionNodeProps) {
  if ('logic' in expr) {
    if (expr.logic === 'NOT') {
      return (
        <div className="cm-expr-group cm-expr-not">
          <div className="cm-expr-group-head">
            <span className="cm-expr-badge not">NOT（条件を満たさない）</span>
            {onRemove && (
              <button
                type="button"
                className="btn-danger cm-btn-xs"
                style={{ marginLeft: 'auto' }}
                onClick={onRemove}
              >
                削除
              </button>
            )}
          </div>
          <div className="cm-expr-children">
            <ConditionNode
              expr={expr.child}
              onChange={(child) => onChange({ logic: 'NOT', child })}
              depth={depth + 1}
            />
          </div>
        </div>
      );
    }

    return (
      <div className={`cm-expr-group cm-expr-${expr.logic.toLowerCase()}`}>
        <div className="cm-expr-group-head">
          <select
            className="cm-select cm-select-sm"
            value={expr.logic}
            onChange={(e) =>
              onChange({
                logic: e.target.value as 'AND' | 'OR',
                children: expr.children,
              })
            }
          >
            <option value="AND">AND（すべて満たす）</option>
            <option value="OR">OR（いずれかを満たす）</option>
          </select>
          <button
            type="button"
            className="btn-secondary cm-btn-xs"
            onClick={() =>
              onChange({
                ...expr,
                children: [
                  ...expr.children,
                  createDefaultConditionLeaf('niji_area_count'),
                ],
              })
            }
          >
            ＋条件
          </button>
          {depth < 2 && (
            <>
              <button
                type="button"
                className="btn-secondary cm-btn-xs"
                onClick={() =>
                  onChange({
                    ...expr,
                    children: [
                      ...expr.children,
                      {
                        logic: expr.logic === 'AND' ? 'OR' : 'AND',
                        children: [createDefaultConditionLeaf('all_colors_face_up')],
                      },
                    ],
                  })
                }
              >
                ＋{expr.logic === 'AND' ? 'OR' : 'AND'}グループ
              </button>
              <button
                type="button"
                className="btn-secondary cm-btn-xs"
                onClick={() =>
                  onChange({
                    ...expr,
                    children: [
                      ...expr.children,
                      {
                        logic: 'NOT',
                        child: createDefaultConditionLeaf('all_colors_face_up'),
                      },
                    ],
                  })
                }
              >
                ＋NOT
              </button>
            </>
          )}
          {onRemove && (
            <button
              type="button"
              className="btn-danger cm-btn-xs"
              style={{ marginLeft: 'auto' }}
              onClick={onRemove}
            >
              削除
            </button>
          )}
        </div>
        <div className="cm-expr-children">
          {expr.children.length === 0 ? (
            <div className="cm-expr-empty">条件なし（常に発動可能）</div>
          ) : (
            expr.children.map((ch, idx) => (
              <ConditionNode
                key={idx}
                expr={ch}
                depth={depth + 1}
                onChange={(nextChild) => {
                  const next = expr.children.map((c, i) =>
                    i === idx ? nextChild : c,
                  );
                  onChange({ ...expr, children: next });
                }}
                onRemove={() => {
                  const next = expr.children.filter((_, i) => i !== idx);
                  onChange({ ...expr, children: next });
                }}
              />
            ))
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="cm-expr-leaf-col">
      <div className="cm-expr-leaf">
        <select
          className="cm-select cm-select-sm"
          value={expr.kind}
          onChange={(e) =>
            onChange(createDefaultConditionLeaf(e.target.value as ConditionLeaf['kind']))
          }
        >
          <option value="niji_area_count">ニジエリア枚数</option>
          <option value="hand_count">手札枚数</option>
          <option value="field_count">場ライバー数</option>
          <option value="log_count">ログ枚数</option>
          <option value="face_up_color_count">表カラー枚数</option>
          <option value="all_colors_face_up">カラーすべて表</option>
          <option value="has_set_card">セットエリアにカードがある</option>
          <option value="under_card_count">カードの下の枚数</option>
          <option value="exists_card">条件を満たすカードが存在</option>
        </select>

        {expr.kind !== 'exists_card' && (
          <select
            className="cm-select cm-select-sm"
            value={expr.owner}
            onChange={(e) =>
              onChange({ ...expr, owner: e.target.value as 'self' | 'opp' })
            }
          >
            <option value="self">自分</option>
            <option value="opp">相手</option>
          </select>
        )}

        {expr.kind === 'under_card_count' && (
          <select
            className="cm-select cm-select-sm"
            value={expr.target}
            onChange={(e) =>
              onChange({ ...expr, target: e.target.value as UnderCardTarget })
            }
          >
            <option value="self">このカードの下</option>
            <option value="stage">ステージの下</option>
            <option value="channel">チャンネルの下</option>
          </select>
        )}

        {expr.kind !== 'exists_card' &&
          expr.kind !== 'all_colors_face_up' &&
          expr.kind !== 'has_set_card' && (
          <>
            <select
              className="cm-select cm-select-sm"
              value={expr.op}
              onChange={(e) =>
                onChange({ ...expr, op: e.target.value as CompareOp })
              }
            >
              {COMPARE_OPS.map((op) => (
                <option key={op} value={op}>
                  {op}
                </option>
              ))}
            </select>
            <input
              type="number"
              className="cm-input cm-input-num"
              value={expr.value}
              onChange={(e) =>
                onChange({ ...expr, value: Number(e.target.value) || 0 })
              }
            />
          </>
        )}

        {onRemove && (
          <button
            type="button"
            className="btn-danger cm-btn-xs"
            style={{ marginLeft: 'auto' }}
            onClick={onRemove}
          >
            ×
          </button>
        )}
      </div>

      {expr.kind === 'exists_card' && (
        <div style={{ paddingLeft: 12 }}>
          <CardFilterNode
            expr={expr.filter}
            onChange={(filter) => onChange({ kind: 'exists_card', filter })}
          />
        </div>
      )}
    </div>
  );
}

/* ==================== メイン：AbilityLogicEditor ==================== */

interface AbilityLogicEditorProps {
  ability: CardAbility;
  onChange: (patch: Partial<CardAbility>) => void;
}

export function AbilityLogicEditor({
  ability,
  onChange,
}: AbilityLogicEditorProps) {
  const hasLogic = Boolean(
    ability.condition ||
      (ability.cost && ability.cost.kind !== 'none') ||
      ability.targetFilter ||
      (ability.actions && ability.actions.length > 0),
  );
  const [open, setOpen] = useState(hasLogic);

  const actions = ability.actions ?? [];
  const cost: AbilityCost = ability.cost ?? { kind: 'none' };

  const updateAction = (idx: number, nextAction: EffectAction) => {
    onChange({
      actions: actions.map((a, i) => (i === idx ? nextAction : a)),
    });
  };

  return (
    <div className="cm-logic-wrap">
      <div className="cm-logic-toggle-row">
        <button
          type="button"
          className="btn-secondary cm-btn-xs"
          onClick={() => setOpen((v) => !v)}
        >
          {open ? '▼ ノーコード効果ビルダーを閉じる' : '▶ ノーコード効果ビルダー (AND/OR条件・アクション)'}
        </button>
        {actions.length > 0 && (
          <span className="cm-badge status-implemented">
            自動実行アクション {actions.length}件
          </span>
        )}
      </div>

      {open && (
        <div className="cm-logic-body">
          {/* 1. 発動条件 (AND/OR) */}
          <div className="cm-logic-block">
            <div className="cm-logic-block-head">
              <strong>発動条件（AND / OR）</strong>
              {!ability.condition ? (
                <button
                  type="button"
                  className="btn-secondary cm-btn-xs"
                  onClick={() =>
                    onChange({
                      condition: {
                        logic: 'AND',
                        children: [createDefaultConditionLeaf('niji_area_count')],
                      },
                    })
                  }
                >
                  ＋発動条件を追加
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-danger cm-btn-xs"
                  onClick={() => onChange({ condition: null })}
                >
                  条件をクリア
                </button>
              )}
            </div>
            {ability.condition && (
              <ConditionNode
                expr={ability.condition}
                onChange={(condition) => onChange({ condition })}
              />
            )}
          </div>

          {/* 2. コスト */}
          <div className="cm-logic-block">
            <div className="cm-logic-block-head">
              <strong>コスト</strong>
              <select
                className="cm-select cm-select-sm"
                value={cost.kind}
                onChange={(e) => {
                  const k = e.target.value as AbilityCost['kind'];
                  if (k === 'none') onChange({ cost: null });
                  else if (k === 'discard_hand')
                    onChange({ cost: { kind: 'discard_hand', count: 1 } });
                  else if (k === 'mill_deck')
                    onChange({ cost: { kind: 'mill_deck', count: 1 } });
                  else if (k === 'send_self_to_log')
                    onChange({ cost: { kind: 'send_self_to_log' } });
                  else if (k === 'send_field_to_log')
                    onChange({
                      cost: {
                        kind: 'send_field_to_log',
                        filter: { field: 'is_self', value: false },
                      },
                    });
                  else if (k === 'reveal_own_color')
                    onChange({ cost: { kind: 'reveal_own_color', count: 1 } });
                  else if (k === 'return_self_to_hand')
                    onChange({ cost: { kind: 'return_self_to_hand' } });
                  else if (k === 'return_set_to_hand')
                    onChange({ cost: { kind: 'return_set_to_hand' } });
                  else
                    onChange({
                      cost: {
                        kind: 'rest_field',
                        filter: {
                          logic: 'AND',
                          children: [{ field: 'is_self', value: false }],
                        },
                      },
                    });
                }}
              >
                <option value="none">コストなし</option>
                <option value="discard_hand">手札をログに置く</option>
                <option value="rest_field">自分のタテライバーをヨコにする</option>
                <option value="send_self_to_log">自身をログに置く</option>
                <option value="send_field_to_log">自ライバーをログに置く</option>
                <option value="reveal_own_color">自分の裏カラーを表にする</option>
                <option value="return_self_to_hand">自身を手札に戻す</option>
                <option value="return_set_to_hand">セットエリアを手札に戻す</option>
                <option value="mill_deck">デッキ上をログに置く</option>
              </select>

              {(cost.kind === 'discard_hand' ||
                cost.kind === 'mill_deck' ||
                cost.kind === 'reveal_own_color') && (
                <input
                  type="number"
                  min={1}
                  className="cm-input cm-input-num"
                  value={cost.count}
                  onChange={(e) =>
                    onChange({
                      cost: { ...cost, count: Math.max(1, Number(e.target.value) || 1) },
                    })
                  }
                />
              )}
            </div>
            {(cost.kind === 'rest_field' || cost.kind === 'send_field_to_log') &&
              cost.filter && (
                <CardFilterNode
                  expr={cost.filter}
                  onChange={(filter) =>
                    onChange({
                      cost:
                        cost.kind === 'rest_field'
                          ? { kind: 'rest_field', filter }
                          : { kind: 'send_field_to_log', filter },
                    })
                  }
                />
              )}
          </div>

          {/* 3. 共通対象フィルタ (AND/OR) */}
          <div className="cm-logic-block">
            <div className="cm-logic-block-head">
              <strong>対象フィルタ（AND / OR）</strong>
              {!ability.targetFilter ? (
                <button
                  type="button"
                  className="btn-secondary cm-btn-xs"
                  onClick={() =>
                    onChange({
                      targetFilter: {
                        logic: 'AND',
                        children: [
                          { field: 'owner', value: 'self' },
                          { field: 'type', value: 'liver' },
                        ],
                      },
                    })
                  }
                >
                  ＋対象フィルタを追加
                </button>
              ) : (
                <button
                  type="button"
                  className="btn-danger cm-btn-xs"
                  onClick={() => onChange({ targetFilter: null })}
                >
                  フィルタをクリア
                </button>
              )}
            </div>
            {ability.targetFilter && (
              <CardFilterNode
                expr={ability.targetFilter}
                onChange={(targetFilter) => onChange({ targetFilter })}
              />
            )}
          </div>

          {/* 4. 実行アクション列 */}
          <div className="cm-logic-block">
            <div className="cm-logic-block-head">
              <strong>実行アクション（上から順に実行）</strong>
              <button
                type="button"
                className="btn-primary cm-btn-xs"
                onClick={() =>
                  onChange({
                    actions: [...actions, createDefaultAction('draw')],
                  })
                }
              >
                ＋アクション追加
              </button>
            </div>

            {actions.length === 0 ? (
              <div className="cm-expr-empty">
                アクション未設定（コード側のハンドラがあればそちらが動作します）
              </div>
            ) : (
              <div className="cm-action-list">
                {actions.map((act, idx) => (
                  <div key={idx} className="cm-action-row">
                    <span className="cm-action-num">#{idx + 1}</span>
                    <select
                      className="cm-select cm-select-sm"
                      value={act.type}
                      onChange={(e) =>
                        updateAction(
                          idx,
                          createDefaultAction(e.target.value as EffectAction['type']),
                        )
                      }
                    >
                      {ACTION_TYPES.map((t) => (
                        <option key={t} value={t}>
                          {ACTION_TYPE_LABELS[t]}
                        </option>
                      ))}
                    </select>

                    {act.type === 'draw_to_hand_size' && (
                      <>
                        <select
                          className="cm-select cm-select-sm"
                          value={act.target}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              target: e.target.value as 'self' | 'opp',
                            })
                          }
                        >
                          <option value="self">自分</option>
                          <option value="opp">相手</option>
                        </select>
                        <span className="cm-unit">手札が</span>
                        <input
                          type="number"
                          min={1}
                          className="cm-input cm-input-num"
                          value={act.handSize}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              handSize: Math.max(1, Number(e.target.value) || 5),
                            })
                          }
                        />
                        <span className="cm-unit">枚になるよう引く</span>
                      </>
                    )}

                    {act.type === 'stack_under_and_trigger' && (
                      <>
                        <select
                          className="cm-select cm-select-sm"
                          value={act.source}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              source: e.target.value as 'deck_top' | 'hand',
                            })
                          }
                        >
                          <option value="deck_top">デッキ上から</option>
                          <option value="hand">手札から</option>
                        </select>
                        <select
                          className="cm-select cm-select-sm"
                          value={act.destination}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              destination: e.target.value as UnderCardTarget,
                            })
                          }
                        >
                          <option value="self">このカードの下へ</option>
                          <option value="stage">ステージの下へ</option>
                          <option value="channel">チャンネルの下へ</option>
                        </select>
                        <span className="cm-unit">達成枚数</span>
                        <input
                          type="number"
                          min={0}
                          className="cm-input cm-input-num"
                          value={act.threshold ?? 3}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              threshold: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                        />
                        <span className="cm-unit">枚</span>
                      </>
                    )}

                    {(act.type === 'draw' || act.type === 'mill') && (
                      <>
                        <select
                          className="cm-select cm-select-sm"
                          value={act.target}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              target: e.target.value as 'self' | 'opp',
                            })
                          }
                        >
                          <option value="self">自分</option>
                          <option value="opp">相手</option>
                        </select>
                        <input
                          type="number"
                          min={1}
                          className="cm-input cm-input-num"
                          value={act.count}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              count: Math.max(1, Number(e.target.value) || 1),
                            })
                          }
                        />
                        <span className="cm-unit">枚</span>
                      </>
                    )}

                    {act.type === 'reveal_color' && (
                      <>
                        <select
                          className="cm-select cm-select-sm"
                          value={act.target}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              target: e.target.value as 'self' | 'opp' | 'both',
                            })
                          }
                        >
                          <option value="self">自分</option>
                          <option value="opp">相手</option>
                          <option value="both">両者1枚ずつ</option>
                        </select>
                        <input
                          type="number"
                          min={1}
                          className="cm-input cm-input-num"
                          value={act.count}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              count: Math.max(1, Number(e.target.value) || 1),
                            })
                          }
                        />
                        <span className="cm-unit">枚</span>
                        <label className="cm-check">
                          <input
                            type="checkbox"
                            checked={Boolean(act.upTo)}
                            onChange={(e) =>
                              updateAction(idx, { ...act, upTo: e.target.checked })
                            }
                          />
                          まで
                        </label>
                      </>
                    )}

                    {act.type === 'search_top_summon' && (
                      <>
                        <span className="cm-unit">上から</span>
                        <input
                          type="number"
                          min={1}
                          className="cm-input cm-input-num"
                          value={act.count}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              count: Math.max(1, Number(e.target.value) || 1),
                            })
                          }
                        />
                        <select
                          className="cm-select cm-select-sm"
                          value={act.orientation}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              orientation: e.target.value as 'vertical' | 'horizontal',
                            })
                          }
                        >
                          <option value="vertical">タテで登場</option>
                          <option value="horizontal">ヨコで登場</option>
                        </select>
                      </>
                    )}

                    {act.type === 'power_mod_conditional' && (
                      <>
                        <span className="cm-unit">通常</span>
                        <input
                          type="number"
                          step={500}
                          className="cm-input cm-input-num"
                          value={act.amount}
                          onChange={(e) =>
                            updateAction(idx, { ...act, amount: Number(e.target.value) || 0 })
                          }
                        />
                        <span className="cm-unit">元パワー≥</span>
                        <input
                          type="number"
                          step={500}
                          className="cm-input cm-input-num"
                          value={act.basePowerThreshold}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              basePowerThreshold: Number(e.target.value) || 0,
                            })
                          }
                        />
                        <span className="cm-unit">なら</span>
                        <input
                          type="number"
                          step={500}
                          className="cm-input cm-input-num"
                          value={act.altAmount}
                          onChange={(e) =>
                            updateAction(idx, { ...act, altAmount: Number(e.target.value) || 0 })
                          }
                        />
                      </>
                    )}

                    {act.type === 'search_top_to_hand' && (
                      <>
                        <span className="cm-unit">上から</span>
                        <input
                          type="number"
                          min={1}
                          className="cm-input cm-input-num"
                          value={act.count}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              count: Math.max(1, Number(e.target.value) || 1),
                            })
                          }
                        />
                        <span className="cm-unit">枚</span>
                      </>
                    )}

                    {act.type === 'power_mod' && (
                      <>
                        <input
                          type="number"
                          step={500}
                          className="cm-input cm-input-num"
                          value={act.amount}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              amount: Number(e.target.value) || 0,
                            })
                          }
                        />
                        <select
                          className="cm-select cm-select-sm"
                          value={act.scope}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              scope: e.target.value as 'pick_one' | 'all' | 'self',
                            })
                          }
                        >
                          <option value="pick_one">1枚選択</option>
                          <option value="all">該当すべて</option>
                          <option value="self">このカード自身</option>
                        </select>
                      </>
                    )}

                    {act.type === 'set_orientation' && (
                      <>
                        <select
                          className="cm-select cm-select-sm"
                          value={act.orientation}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              orientation: e.target.value as
                                | 'vertical'
                                | 'horizontal',
                            })
                          }
                        >
                          <option value="vertical">タテにする</option>
                          <option value="horizontal">ヨコにする</option>
                        </select>
                        <select
                          className="cm-select cm-select-sm"
                          value={act.scope}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              scope: e.target.value as 'pick_one' | 'all',
                            })
                          }
                        >
                          <option value="pick_one">1枚選択</option>
                          <option value="all">該当すべて</option>
                        </select>
                      </>
                    )}

                    {(act.type === 'freeze' ||
                      act.type === 'cant_color_call' ||
                      act.type === 'cant_attack' ||
                      act.type === 'cant_block' ||
                      act.type === 'send_to_log' ||
                      act.type === 'return_to_hand' ||
                      act.type === 'send_to_set_area') && (
                      <>
                        <select
                          className="cm-select cm-select-sm"
                          value={act.scope}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              scope: e.target.value as 'pick_one' | 'all',
                            })
                          }
                        >
                          <option value="pick_one">指定枚数選択</option>
                          <option value="all">該当すべて</option>
                        </select>
                        {act.scope === 'pick_one' && (
                          <>
                            <input
                              type="number"
                              min={1}
                              className="cm-input cm-input-num"
                              value={act.count ?? 1}
                              onChange={(e) =>
                                updateAction(idx, {
                                  ...act,
                                  count: Math.max(1, Number(e.target.value) || 1),
                                })
                              }
                            />
                            <span className="cm-unit">枚</span>
                            <label className="cm-check">
                              <input
                                type="checkbox"
                                checked={Boolean(act.upTo)}
                                onChange={(e) =>
                                  updateAction(idx, { ...act, upTo: e.target.checked })
                                }
                              />
                              まで
                            </label>
                          </>
                        )}
                      </>
                    )}

                    {act.type === 'grant_all_colors' && (
                      <select
                        className="cm-select cm-select-sm"
                        value={act.scope}
                        onChange={(e) =>
                          updateAction(idx, {
                            ...act,
                            scope: e.target.value as 'pick_one' | 'all' | 'self',
                          })
                        }
                      >
                        <option value="self">このカード自身</option>
                        <option value="pick_one">1枚選択</option>
                        <option value="all">該当すべて</option>
                      </select>
                    )}

                    {act.type === 'play_stage_from_zone' && (
                      <select
                        className="cm-select cm-select-sm"
                        value={act.zone}
                        onChange={(e) =>
                          updateAction(idx, {
                            ...act,
                            zone: e.target.value as 'hand' | 'log',
                          })
                        }
                      >
                        <option value="hand">手札から</option>
                        <option value="log">ログから</option>
                      </select>
                    )}

                    {act.type === 'place_in_set_area' && (
                      <select
                        className="cm-select cm-select-sm"
                        value={act.zone}
                        onChange={(e) =>
                          updateAction(idx, {
                            ...act,
                            zone: e.target.value as 'hand' | 'log' | 'deck_top',
                          })
                        }
                      >
                        <option value="hand">手札から</option>
                        <option value="log">ログから</option>
                        <option value="deck_top">デッキ上3枚から</option>
                      </select>
                    )}

                    {act.type === 'summon_from_zone' && (
                      <>
                        <select
                          className="cm-select cm-select-sm"
                          value={act.zone}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              zone: e.target.value as 'hand' | 'log' | 'deck',
                            })
                          }
                        >
                          <option value="hand">手札から</option>
                          <option value="log">ログから</option>
                          <option value="deck">デッキから</option>
                        </select>
                        <select
                          className="cm-select cm-select-sm"
                          value={act.orientation}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              orientation: e.target.value as
                                | 'vertical'
                                | 'horizontal',
                            })
                          }
                        >
                          <option value="vertical">タテで登場</option>
                          <option value="horizontal">ヨコで登場</option>
                        </select>
                      </>
                    )}

                    {act.type === 'reveal_top_and_branch' && (
                      <>
                        <span className="cm-unit">上から</span>
                        <input
                          type="number"
                          min={1}
                          className="cm-input cm-input-num"
                          value={act.count}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              count: Math.max(1, Number(e.target.value) || 1),
                            })
                          }
                        />
                        <select
                          className="cm-select cm-select-sm"
                          value={act.check}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              check: e.target.value as
                                | 'all_same_level'
                                | 'all_level_eq'
                                | 'any_not_level_eq'
                                | 'matches_filter',
                            })
                          }
                        >
                          <option value="all_same_level">すべて同じLv</option>
                          <option value="all_level_eq">すべて指定Lv</option>
                          <option value="any_not_level_eq">指定Lv以外を含む</option>
                          <option value="matches_filter">フィルタ一致</option>
                        </select>
                        {(act.check === 'all_level_eq' ||
                          act.check === 'any_not_level_eq') && (
                          <input
                            type="number"
                            className="cm-input cm-input-num"
                            value={act.checkValue ?? 3}
                            onChange={(e) =>
                              updateAction(idx, {
                                ...act,
                                checkValue: Number(e.target.value) || 0,
                              })
                            }
                          />
                        )}
                        <span className="cm-unit">
                          (分岐先 {act.thenActions.length}件)
                        </span>
                      </>
                    )}

                    {act.type === 'reorder_top_deck' && (
                      <>
                        <span className="cm-unit">上から</span>
                        <input
                          type="number"
                          min={1}
                          className="cm-input cm-input-num"
                          value={act.count}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              count: Math.max(1, Number(e.target.value) || 3),
                            })
                          }
                        />
                        <select
                          className="cm-select cm-select-sm"
                          value={act.position}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              position: e.target.value as 'top' | 'bottom' | 'top_or_bottom',
                            })
                          }
                        >
                          <option value="top">デッキの上へ</option>
                          <option value="bottom">デッキの下へ</option>
                          <option value="top_or_bottom">上か下へ</option>
                        </select>
                      </>
                    )}

                    {act.type === 'split_top_deck' && (
                      <span className="cm-unit">
                        上{act.count}枚 → 手札{act.handCount} / 次:{act.secondDest} / 残:{act.restDest}
                      </span>
                    )}

                    {act.type === 'conditional_branch' && (
                      <span className="cm-unit">
                        (真:{act.thenActions.length}件 / 偽:{act.elseActions?.length ?? 0}件)
                      </span>
                    )}

                    {act.type === 'reveal_color_and_branch' && (
                      <select
                        className="cm-select cm-select-sm"
                        value={act.matchMode}
                        onChange={(e) =>
                          updateAction(idx, {
                            ...act,
                            matchMode: e.target.value as 'self_colors' | 'declare_color',
                          })
                        }
                      >
                        <option value="self_colors">自身の持つ色と一致</option>
                        <option value="declare_color">任意の色を宣言</option>
                      </select>
                    )}

                    {act.type === 'cost_value_override' && (
                      <>
                        <input
                          type="number"
                          min={2}
                          className="cm-input cm-input-num"
                          value={act.value}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              value: Math.max(1, Number(e.target.value) || 2),
                            })
                          }
                        />
                        <span className="cm-unit">枚分のコスト</span>
                      </>
                    )}

                    {act.type === 'deck_level_override' && (
                      <>
                        <span className="cm-unit">デッキで Lv.</span>
                        <input
                          type="number"
                          min={0}
                          className="cm-input cm-input-num"
                          value={act.level}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              level: Math.max(0, Number(e.target.value) || 0),
                            })
                          }
                        />
                        <span className="cm-unit">として扱う</span>
                      </>
                    )}

                    {act.type === 'revive_lost_liver' && (
                      <select
                        className="cm-select cm-select-sm"
                        value={act.orientation}
                        onChange={(e) =>
                          updateAction(idx, {
                            ...act,
                            orientation: e.target.value as 'vertical' | 'horizontal',
                          })
                        }
                      >
                        <option value="horizontal">ヨコで復活</option>
                        <option value="vertical">タテで復活</option>
                      </select>
                    )}

                    {act.type === 'stack_lost_liver_under' && (
                      <span className="cm-unit">
                        {act.destination}の下へ (達成:{act.threshold ?? 3}枚)
                      </span>
                    )}

                    {(act.type === 'cancel_battle' ||
                      act.type === 'cancel_attack' ||
                      act.type === 'cancel_color_call') && (
                      <label className="cm-check">
                        <input
                          type="checkbox"
                          checked={Boolean(act.requireSelfHorizontal)}
                          onChange={(e) =>
                            updateAction(idx, {
                              ...act,
                              requireSelfHorizontal: e.target.checked,
                            })
                          }
                        />
                        自身ヨコ必須
                      </label>
                    )}

                    <button
                      type="button"
                      className="btn-danger cm-btn-xs"
                      style={{ marginLeft: 'auto' }}
                      onClick={() =>
                        onChange({
                          actions: actions.filter((_, i) => i !== idx),
                        })
                      }
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

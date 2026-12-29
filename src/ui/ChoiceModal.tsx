import { useEffect, useState } from 'react';
import { getCardDef } from '../engine/starterCards.ts';
import {
  COLOR_HEX,
  COLOR_LABELS,
  type CardDefinition,
  type PendingChoice,
} from '../engine/types.ts';

interface ChoiceModalProps {
  choice: PendingChoice;
  onResolve: (selectedIds: string[]) => void;
  onHoverCard: (def: CardDefinition) => void;
}

export function ChoiceModal({
  choice,
  onResolve,
  onHoverCard,
}: ChoiceModalProps) {
  const [orderedIds, setOrderedIds] = useState<string[]>([]);

  const isTopOrBottom =
    choice.kind === 'order_cards' &&
    choice.continuation.type === 'order_to_deck' &&
    choice.continuation.position === 'top_or_bottom';
  const isMulti = choice.kind === 'pick_multiple';
  const maxSelect = choice.maxSelect ?? choice.cards.length;
  const minSelect = choice.minSelect ?? (choice.canSkip ? 0 : 1);
  const isFieldPick =
    choice.continuation.type === 'pick_field_effect' ||
    choice.continuation.type === 'pick_opp_field_effect' ||
    choice.continuation.type === 'sacrifice_field_for_effect';

  useEffect(() => {
    if (isTopOrBottom && choice.cards.length === 1) {
      setOrderedIds([choice.cards[0]!.instanceId]);
    } else {
      setOrderedIds([]);
    }
  }, [choice.id, isTopOrBottom, choice.cards]);

  const eligibleSet = choice.eligibleIds ? new Set(choice.eligibleIds) : null;

  const toggleOrder = (instanceId: string) => {
    setOrderedIds((prev) =>
      prev.includes(instanceId)
        ? prev.filter((id) => id !== instanceId)
        : [...prev, instanceId],
    );
  };

  const toggleMulti = (instanceId: string) => {
    setOrderedIds((prev) => {
      if (prev.includes(instanceId)) {
        return prev.filter((id) => id !== instanceId);
      }
      if (prev.length >= maxSelect) return prev;
      return [...prev, instanceId];
    });
  };

  return (
    <div className="modal-backdrop">
      <div className="modal-card modal-card-wide">
        <h2>{choice.title}</h2>
        <p>{choice.description}</p>

        <div
          style={{
            display: 'flex',
            gap: 10,
            justifyContent: 'center',
            flexWrap: 'wrap',
            marginBottom: 18,
          }}
        >
          {choice.cards.map((card) => {
            const def = getCardDef(card.cardId, card.artId);
            const isEligible =
              choice.kind === 'order_cards' ||
              !eligibleSet ||
              eligibleSet.has(card.instanceId);
            const orderIdx = orderedIds.indexOf(card.instanceId);
            const isPicked = orderIdx !== -1;

            const isConfirm = choice.kind === 'confirm';
            const effPower =
              def.power !== undefined
                ? Math.max(0, def.power + (card.powerModifier ?? 0))
                : undefined;
            return (
              <button
                key={card.instanceId}
                type="button"
                disabled={!isEligible || isConfirm}
                className={[
                  'game-card has-art',
                  isFieldPick && card.orientation === 'horizontal' ? 'horizontal' : '',
                  !isConfirm && isEligible ? 'targetable' : '',
                  isPicked ? 'selected' : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                style={{
                  opacity: isEligible ? 1 : 0.42,
                  cursor: isConfirm ? 'default' : undefined,
                  backgroundImage: `linear-gradient(to bottom, rgba(10,15,28,0) 0%, rgba(10,15,28,0) 66%, rgba(10,15,28,0.82) 100%), url(${def.imageUrl})`,
                }}
                onClick={() => {
                  onHoverCard(def);
                  if (isConfirm) return;
                  if (choice.kind === 'order_cards') {
                    toggleOrder(card.instanceId);
                  } else if (isMulti) {
                    toggleMulti(card.instanceId);
                  } else {
                    onResolve([card.instanceId]);
                  }
                }}
              >
                {choice.kind === 'order_cards' && isPicked && (
                  <span className="card-action-overlay">
                    {orderIdx + 1}番目
                  </span>
                )}
                {isMulti && isPicked && (
                  <span className="card-action-overlay">✓ 選択中</span>
                )}
                {choice.kind !== 'order_cards' &&
                  !isMulti &&
                  !isConfirm &&
                  isEligible && (
                    <span className="card-action-overlay">選ぶ</span>
                  )}
                <div className="card-top">
                  <span className="lv-badge">Lv.{def.level}</span>
                  {effPower !== undefined && (
                    <span
                      className={[
                        'power-badge',
                        card.powerModifier > 0 ? 'power-up' : '',
                        card.powerModifier < 0 ? 'power-down' : '',
                      ]
                        .filter(Boolean)
                        .join(' ')}
                    >
                      P{effPower}
                    </span>
                  )}
                </div>
                {isFieldPick && (
                  <div className="card-badges-mid">
                    {card.cantStandNextTurn && (
                      <span className="mini-tag frz">タテ不可</span>
                    )}
                    {card.cantColorCallThisTurn && (
                      <span className="mini-tag debuff">コール不可</span>
                    )}
                    {card.cantAttackThisTurn && (
                      <span className="mini-tag debuff">攻撃不可</span>
                    )}
                    {card.cantBlockThisTurn && (
                      <span className="mini-tag debuff">BLK不可</span>
                    )}
                    {card.allColorsThisTurn && (
                      <span className="mini-tag rainbow">全色</span>
                    )}
                  </div>
                )}
                <div className="card-bottom">
                  <div className="card-name">{def.name}</div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                    }}
                  >
                    <div className="color-dots">
                      {def.colors.map((c) => (
                        <span
                          key={c}
                          className="color-dot"
                          style={{ backgroundColor: COLOR_HEX[c] }}
                          title={COLOR_LABELS[c]}
                        />
                      ))}
                    </div>
                    {isFieldPick && card.orientation === 'horizontal' && (
                      <span className="orient-tag">ヨコ</span>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>

        <div className="modal-actions">
          {choice.kind === 'confirm' && (
            <>
              <button
                type="button"
                className="btn-primary"
                onClick={() => onResolve(['YES'])}
              >
                発動する
              </button>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => onResolve([])}
              >
                発動しない
              </button>
            </>
          )}
          {isMulti && (
            <>
              <button
                type="button"
                className="btn-primary"
                disabled={orderedIds.length < minSelect}
                onClick={() => onResolve(orderedIds)}
              >
                選択を確定 ({orderedIds.length}/{maxSelect})
              </button>
              {orderedIds.length > 0 && (
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setOrderedIds([])}
                >
                  選択リセット
                </button>
              )}
            </>
          )}
          {choice.kind === 'order_cards' && (
            <>
              {isTopOrBottom ? (
                <>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={orderedIds.length !== choice.cards.length}
                    onClick={() => onResolve(['TOP', ...orderedIds])}
                  >
                    デッキの上に置く ({orderedIds.length}/{choice.cards.length})
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    disabled={orderedIds.length !== choice.cards.length}
                    onClick={() => onResolve(['BOTTOM', ...orderedIds])}
                  >
                    デッキの下に置く ({orderedIds.length}/{choice.cards.length})
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="btn-primary"
                  disabled={orderedIds.length !== choice.cards.length}
                  onClick={() => onResolve(orderedIds)}
                >
                  この順番で確定 ({orderedIds.length}/{choice.cards.length})
                </button>
              )}
              <button
                type="button"
                className="btn-secondary"
                onClick={() => setOrderedIds([])}
              >
                順番リセット
              </button>
            </>
          )}
          {choice.kind !== 'order_cards' &&
            choice.kind !== 'confirm' &&
            !isMulti &&
            choice.canSkip && (
              <button
                type="button"
                className="btn-secondary"
                onClick={() => onResolve([])}
              >
                発動しない（スキップ）
              </button>
            )}
        </div>
      </div>
    </div>
  );
}

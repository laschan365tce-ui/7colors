import { useEffect, useState, type CSSProperties } from 'react';
import {
  COLOR_HEX,
  COLOR_LABELS,
  COLOR_SHORT,
  SEVEN_COLORS,
  type SevenColor,
} from '../engine/types.ts';
import { IconClose } from './Icons.tsx';

interface RealColorCardModalProps {
  onClose: () => void;
}

interface LineCard {
  color: SevenColor;
  faceUp: boolean;
  taken: boolean;
}

interface PersistedRealColorState {
  colorLine: LineCard[];
  nijiColors: SevenColor[];
}

const STORAGE_KEY = '7colors_real_color_state_v1';

function shuffleColors(colors: readonly SevenColor[]): SevenColor[] {
  const arr = [...colors];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

function createInitialState(): PersistedRealColorState {
  return {
    colorLine: shuffleColors(SEVEN_COLORS).map((color) => ({
      color,
      faceUp: false,
      taken: false,
    })),
    nijiColors: [],
  };
}

function loadState(): PersistedRealColorState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createInitialState();
    const parsed = JSON.parse(raw) as Partial<PersistedRealColorState>;
    if (
      !Array.isArray(parsed.colorLine) ||
      parsed.colorLine.length !== 7 ||
      !Array.isArray(parsed.nijiColors)
    ) {
      return createInitialState();
    }
    return {
      colorLine: parsed.colorLine.map((c) => ({
        color: SEVEN_COLORS.includes(c.color) ? c.color : 'red',
        faceUp: Boolean(c.faceUp),
        taken: Boolean(c.taken),
      })),
      nijiColors: parsed.nijiColors.filter((c): c is SevenColor =>
        SEVEN_COLORS.includes(c),
      ),
    };
  } catch {
    return createInitialState();
  }
}

interface WakeLockSentinelLike {
  release: () => Promise<void>;
}

export function RealColorCardModal({ onClose }: RealColorCardModalProps) {
  const [state, setState] = useState<PersistedRealColorState>(loadState);
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const [wakeSupported] = useState<boolean>(() =>
    typeof navigator !== 'undefined' && 'wakeLock' in navigator,
  );
  const [wakeActive, setWakeActive] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // ignore storage quota errors
    }
  }, [state]);

  // Keep screen awake when toggled on (useful on table during real matches)
  useEffect(() => {
    if (!wakeActive || !wakeSupported) return;
    let sentinel: WakeLockSentinelLike | null = null;
    let cancelled = false;
    const req = async () => {
      try {
        const nav = navigator as unknown as {
          wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinelLike> };
        };
        if (nav.wakeLock) {
          const s = await nav.wakeLock.request('screen');
          if (cancelled) {
            await s.release();
          } else {
            sentinel = s;
          }
        }
      } catch {
        if (!cancelled) setWakeActive(false);
      }
    };
    void req();
    return () => {
      cancelled = true;
      if (sentinel) void sentinel.release().catch(() => {});
    };
  }, [wakeActive, wakeSupported]);

  const remainingLineCount = state.colorLine.filter((c) => !c.taken).length;
  const nijiCount = state.nijiColors.length;
  const isNijiComplete = nijiCount === 7;
  const selectedCard =
    selectedIdx !== null ? state.colorLine[selectedIdx] ?? null : null;

  const handleLineTap = (idx: number) => {
    const card = state.colorLine[idx];
    if (!card) return;
    setConfirmReset(false);

    if (card.taken) {
      setSelectedIdx((prev) => (prev === idx ? null : idx));
      return;
    }

    if (!card.faceUp) {
      setState((prev) => ({
        ...prev,
        colorLine: prev.colorLine.map((c, i) =>
          i === idx ? { ...c, faceUp: true } : c,
        ),
      }));
      setSelectedIdx(idx);
      return;
    }

    setSelectedIdx((prev) => (prev === idx ? null : idx));
  };

  const flipSelectedDown = () => {
    if (selectedIdx === null) return;
    setState((prev) => ({
      ...prev,
      colorLine: prev.colorLine.map((c, i) =>
        i === selectedIdx ? { ...c, faceUp: false } : c,
      ),
    }));
    setSelectedIdx(null);
  };

  const markSelectedTaken = (alsoAddToMyNiji: boolean) => {
    if (selectedIdx === null) return;
    const card = state.colorLine[selectedIdx];
    if (!card) return;
    setState((prev) => ({
      colorLine: prev.colorLine.map((c, i) =>
        i === selectedIdx ? { ...c, faceUp: true, taken: true } : c,
      ),
      nijiColors:
        alsoAddToMyNiji && !prev.nijiColors.includes(card.color)
          ? [...prev.nijiColors, card.color]
          : prev.nijiColors,
    }));
    setSelectedIdx(null);
  };

  const restoreSelectedCard = () => {
    if (selectedIdx === null) return;
    setState((prev) => ({
      ...prev,
      colorLine: prev.colorLine.map((c, i) =>
        i === selectedIdx ? { ...c, taken: false, faceUp: true } : c,
      ),
    }));
    setSelectedIdx(null);
  };

  const toggleNijiColor = (color: SevenColor) => {
    setConfirmReset(false);
    setState((prev) => ({
      ...prev,
      nijiColors: prev.nijiColors.includes(color)
        ? prev.nijiColors.filter((c) => c !== color)
        : [...prev.nijiColors, color],
    }));
  };

  const shuffleRemainingFaceDown = () => {
    setConfirmReset(false);
    setSelectedIdx(null);
    setState((prev) => {
      const remainingColors = shuffleColors(
        prev.colorLine.filter((c) => !c.taken).map((c) => c.color),
      );
      let cursor = 0;
      const nextLine = prev.colorLine.map((c) => {
        if (c.taken) return c;
        const color = remainingColors[cursor++]!;
        return { color, faceUp: false, taken: false };
      });
      return { ...prev, colorLine: nextLine };
    });
  };

  const flipAllRemainingDown = () => {
    setConfirmReset(false);
    setSelectedIdx(null);
    setState((prev) => ({
      ...prev,
      colorLine: prev.colorLine.map((c) =>
        c.taken ? c : { ...c, faceUp: false },
      ),
    }));
  };

  const resetMatch = () => {
    setState(createInitialState());
    setSelectedIdx(null);
    setConfirmReset(false);
  };

  return (
    <div className="modal-backdrop rcc-backdrop">
      <div className="rcc-shell" role="dialog" aria-modal="true" aria-label="カラーカード">
        {/* ヘッダー */}
        <header className="rcc-header">
          <div className="rcc-title-wrap">
            <span className="rcc-title-en">REAL PLAY</span>
            <h2 className="rcc-title-jp">カラーカード</h2>
          </div>
          <div className="rcc-header-actions">
            {wakeSupported && (
              <button
                type="button"
                className={`rcc-pill-btn ${wakeActive ? 'is-active' : ''}`}
                onClick={() => setWakeActive((v) => !v)}
              >
                {wakeActive ? '常灯 ON' : '常灯'}
              </button>
            )}
            <button
              type="button"
              className="rcc-close-btn"
              onClick={onClose}
              aria-label="閉じる"
              title="閉じる"
            >
              <IconClose size={18} />
            </button>
          </div>
        </header>

        <div className="rcc-body">
          {/* セクション1：自分のカラーライン（7枚） */}
          <section className="rcc-section">
            <div className="rcc-section-head">
              <h3>カラーライン</h3>
              <span className="rcc-count-pill">残り {remainingLineCount} / 7</span>
            </div>
            <p className="rcc-help">
              裏向きをタップで表にめくります。表のカードをタップで操作できます。
            </p>

            <div className="rcc-line-grid">
              {state.colorLine.map((card, idx) => {
                const isSelected = selectedIdx === idx;
                return (
                  <button
                    key={`line-${idx}`}
                    type="button"
                    className={[
                      'rcc-line-card',
                      card.taken ? 'is-taken' : card.faceUp ? 'is-faceup' : 'is-facedown',
                      isSelected ? 'is-selected' : '',
                    ]
                      .filter(Boolean)
                      .join(' ')}
                    style={
                      card.faceUp && !card.taken
                        ? { background: COLOR_HEX[card.color] }
                        : undefined
                    }
                    onClick={() => handleLineTap(idx)}
                  >
                    <span className="rcc-slot-no">{idx + 1}</span>
                    {card.taken ? (
                      <>
                        <span className="rcc-line-code">済</span>
                        <span className="rcc-line-name">{COLOR_SHORT[card.color]}</span>
                      </>
                    ) : card.faceUp ? (
                      <>
                        <span className="rcc-line-code">{COLOR_SHORT[card.color]}</span>
                        <span className="rcc-line-name">{COLOR_LABELS[card.color]}</span>
                      </>
                    ) : (
                      <span className="rcc-line-q">?</span>
                    )}
                  </button>
                );
              })}
            </div>

            {/* 選択中のカラーカード操作バー */}
            {selectedCard && (
              <div className="rcc-action-bar">
                <div className="rcc-action-info">
                  <span
                    className="rcc-color-dot"
                    style={{ background: COLOR_HEX[selectedCard.color] }}
                  />
                  <strong>
                    {selectedIdx! + 1}番：{COLOR_SHORT[selectedCard.color]}（{COLOR_LABELS[selectedCard.color]}）
                  </strong>
                </div>
                <div className="rcc-action-btns">
                  {selectedCard.taken ? (
                    <button
                      type="button"
                      className="rcc-act-btn is-primary"
                      onClick={restoreSelectedCard}
                    >
                      ラインに戻す
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        className="rcc-act-btn is-primary"
                        onClick={() => markSelectedTaken(false)}
                      >
                        コール成功（外す）
                      </button>
                      <button
                        type="button"
                        className="rcc-act-btn is-niji"
                        onClick={() => markSelectedTaken(true)}
                      >
                        自分のにじエリアへ
                      </button>
                      <button
                        type="button"
                        className="rcc-act-btn"
                        onClick={flipSelectedDown}
                      >
                        裏に戻す
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    className="rcc-act-btn is-ghost"
                    onClick={() => setSelectedIdx(null)}
                  >
                    閉じる
                  </button>
                </div>
              </div>
            )}

            <div className="rcc-sub-actions">
              <button
                type="button"
                className="rcc-mini-btn"
                onClick={flipAllRemainingDown}
              >
                未獲得を裏にする
              </button>
              <button
                type="button"
                className="rcc-mini-btn"
                onClick={shuffleRemainingFaceDown}
              >
                残りをシャッフル
              </button>
            </div>
          </section>

          {/* セクション2：自分のにじエリア（7色） */}
          <section className={`rcc-section rcc-niji-section ${isNijiComplete ? 'is-complete' : ''}`}>
            <div className="rcc-section-head">
              <h3>自分のにじエリア</h3>
              <span className={`rcc-count-pill ${isNijiComplete ? 'is-complete' : ''}`}>
                {nijiCount} / 7
              </span>
            </div>

            {isNijiComplete ? (
              <div className="rcc-complete-banner">
                7色コンプリート！虹完成！
              </div>
            ) : (
              <p className="rcc-help">
                カラーコールが成功した色をタップすると、にじエリアに出せます（再タップで解除）。
              </p>
            )}

            <div className="rcc-niji-grid">
              {SEVEN_COLORS.map((col) => {
                const active = state.nijiColors.includes(col);
                return (
                  <button
                    key={col}
                    type="button"
                    className={`rcc-niji-card ${active ? 'is-active' : ''}`}
                    style={
                      {
                        ['--rcc-col' as string]: COLOR_HEX[col],
                      } as CSSProperties
                    }
                    onClick={() => toggleNijiColor(col)}
                    aria-pressed={active}
                  >
                    <span className="rcc-niji-code">{COLOR_SHORT[col]}</span>
                    <span className="rcc-niji-label">{COLOR_LABELS[col]}</span>
                    <span className="rcc-niji-state">{active ? '獲得' : '未'}</span>
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {/* フッター */}
        <footer className="rcc-footer">
          {confirmReset ? (
            <div className="rcc-reset-confirm">
              <span>すべてリセットしてシャッフルしますか？</span>
              <div className="rcc-reset-btns">
                <button
                  type="button"
                  className="rcc-footer-btn is-danger"
                  onClick={resetMatch}
                >
                  リセットする
                </button>
                <button
                  type="button"
                  className="rcc-footer-btn"
                  onClick={() => setConfirmReset(false)}
                >
                  やめる
                </button>
              </div>
            </div>
          ) : (
            <>
              <button
                type="button"
                className="rcc-footer-btn is-danger-outline"
                onClick={() => setConfirmReset(true)}
              >
                新しい対戦（リセット＆シャッフル）
              </button>
              <button
                type="button"
                className="rcc-footer-btn is-dark"
                onClick={onClose}
              >
                ホームへ戻る
              </button>
            </>
          )}
        </footer>
      </div>
    </div>
  );
}

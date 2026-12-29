import { useEffect, useMemo, useState } from 'react';
import type { ManagedCardEntryDto } from './CardManagerModal.tsx';
import { IconMinus, IconPlus } from './Icons.tsx';

export type CollectionCounts = Record<string, number>;

const STORAGE_KEY = '7colors_collection_v1';

function loadCollection(): CollectionCounts {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const clean: CollectionCounts = {};
    for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) {
        clean[k] = Math.floor(n);
      }
    }
    return clean;
  } catch {
    return {};
  }
}

function isMobileViewport(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(max-width: 768px)').matches
  );
}

interface VariantTile {
  managementNo: string;
  cardNumber: string;
  setCode: string;
  name: string;
  type: string;
  level: number | null;
  rarity: string;
  isDefault: boolean;
  isParallel: boolean;
  imageUrl: string;
  fullImageUrl: string;
}

type OwnedFilter = 'all' | 'owned' | 'unowned' | 'under4' | 'parallel';

interface CollectionManagerViewProps {
  entries: ManagedCardEntryDto[];
  sets: string[];
  loading: boolean;
}

export function CollectionManagerView({
  entries,
  sets,
  loading,
}: CollectionManagerViewProps) {
  const [counts, setCounts] = useState<CollectionCounts>(loadCollection);
  const [search, setSearch] = useState('');
  const [setFilter, setSetFilter] = useState('all');
  const [ownedFilter, setOwnedFilter] = useState<OwnedFilter>('all');
  const [showVariants, setShowVariants] = useState(true);
  const [quickTapPlus, setQuickTapPlus] = useState(false);
  const [transferOpen, setTransferOpen] = useState(false);
  const [importText, setImportText] = useState('');
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [zoomTile, setZoomTile] = useState<VariantTile | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(counts));
    } catch {
      // ignore storage quota errors
    }
  }, [counts]);

  const showStatus = (msg: string) => {
    setStatusMsg(msg);
    window.setTimeout(() => {
      setStatusMsg((prev) => (prev === msg ? null : prev));
    }, 3000);
  };

  const allTiles = useMemo<VariantTile[]>(() => {
    const mobile = isMobileViewport();
    const list: VariantTile[] = [];
    for (const entry of entries) {
      const r = entry.record;
      const ext = r.imageExt || 'png';
      const vars =
        r.variants && r.variants.length > 0
          ? r.variants
          : [
              {
                managementNo: r.cardNumber,
                rarity: r.rarity,
                illustrator: r.illustrator ?? null,
                product: r.product ?? '',
                isDefault: true,
              },
            ];
      for (let i = 0; i < vars.length; i++) {
        const v = vars[i]!;
        const mgmt = v.managementNo || r.cardNumber;
        const isDefault = Boolean(v.isDefault) || (i === 0 && !vars.some((x) => x.isDefault));
        list.push({
          managementNo: mgmt,
          cardNumber: r.cardNumber,
          setCode: r.setCode || 'OTHER',
          name: r.name,
          type: r.type,
          level: r.level,
          rarity: v.rarity || r.rarity || '',
          isDefault,
          isParallel: !isDefault,
          fullImageUrl: `/cards/${mgmt}.${ext}`,
          imageUrl: mobile ? `/cards_mobile/${mgmt}.webp` : `/cards/${mgmt}.${ext}`,
        });
      }
    }
    return list;
  }, [entries]);

  const stats = useMemo(() => {
    const baseCards = new Set<string>();
    const ownedBaseCards = new Set<string>();
    let ownedVariants = 0;
    let totalCopies = 0;

    for (const t of allTiles) {
      baseCards.add(t.cardNumber);
      const n = counts[t.managementNo] ?? 0;
      if (n > 0) {
        ownedBaseCards.add(t.cardNumber);
        ownedVariants++;
        totalCopies += n;
      }
    }

    const totalBase = baseCards.size;
    const ownedBase = ownedBaseCards.size;
    const pct = totalBase > 0 ? Math.round((ownedBase / totalBase) * 100) : 0;

    return {
      totalBase,
      ownedBase,
      totalVariants: allTiles.length,
      ownedVariants,
      totalCopies,
      pct,
    };
  }, [allTiles, counts]);

  const filteredTiles = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allTiles.filter((t) => {
      if (!showVariants && !t.isDefault) return false;
      if (setFilter !== 'all' && t.setCode !== setFilter) return false;
      if (q) {
        const hay = `${t.managementNo} ${t.cardNumber} ${t.name} ${t.rarity}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      const n = counts[t.managementNo] ?? 0;
      if (ownedFilter === 'owned' && n <= 0) return false;
      if (ownedFilter === 'unowned' && n > 0) return false;
      if (ownedFilter === 'under4' && n >= 4) return false;
      if (ownedFilter === 'parallel' && !t.isParallel) return false;
      return true;
    });
  }, [allTiles, counts, search, setFilter, ownedFilter, showVariants]);

  const updateCount = (managementNo: string, delta: number) => {
    setCounts((prev) => {
      const cur = prev[managementNo] ?? 0;
      const next = Math.max(0, Math.min(99, cur + delta));
      if (next === cur) return prev;
      if (next === 0) {
        const copy = { ...prev };
        delete copy[managementNo];
        return copy;
      }
      return { ...prev, [managementNo]: next };
    });
  };

  const handleExport = () => {
    const json = JSON.stringify({ version: 1, counts }, null, 2);
    setImportText(json);
    if (navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(json)
        .then(() => showStatus('所持データをクリップボードにコピーしました'))
        .catch(() => showStatus('下のテキスト欄からコピーしてください'));
    } else {
      showStatus('下のテキスト欄からコピーしてください');
    }
  };

  const handleImport = () => {
    try {
      const parsed = JSON.parse(importText.trim()) as
        | { counts?: Record<string, unknown> }
        | Record<string, unknown>;
      const source =
        parsed && typeof parsed === 'object' && 'counts' in parsed && parsed.counts && typeof parsed.counts === 'object'
          ? (parsed.counts as Record<string, unknown>)
          : (parsed as Record<string, unknown>);
      const next: CollectionCounts = {};
      for (const [k, v] of Object.entries(source)) {
        const n = Number(v);
        if (Number.isFinite(n) && n > 0) {
          next[k] = Math.min(99, Math.floor(n));
        }
      }
      setCounts(next);
      showStatus(`読み込み完了（${Object.keys(next).length}種）`);
    } catch {
      showStatus('JSONの形式が正しくありません');
    }
  };

  return (
    <div className="col-view">
      {/* 集計バー */}
      <div className="col-summary">
        <div className="col-summary-item">
          <span className="col-summary-label">種類所持</span>
          <strong>
            {stats.ownedBase} / {stats.totalBase} ({stats.pct}%)
          </strong>
        </div>
        <div className="col-summary-item">
          <span className="col-summary-label">版別所持</span>
          <strong>
            {stats.ownedVariants} / {stats.totalVariants}
          </strong>
        </div>
        <div className="col-summary-item">
          <span className="col-summary-label">合計枚数</span>
          <strong>{stats.totalCopies}枚</strong>
        </div>
      </div>

      {statusMsg && <div className="col-status-banner">{statusMsg}</div>}

      {/* 絞り込み・モード切替 */}
      <div className="col-controls">
        <input
          type="text"
          className="cm-input col-search"
          placeholder="カード名・番号・レアリティで検索..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <div className="col-filter-row">
          <select
            className="cm-select"
            value={setFilter}
            onChange={(e) => setSetFilter(e.target.value)}
          >
            <option value="all">すべての弾</option>
            {sets.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <select
            className="cm-select"
            value={ownedFilter}
            onChange={(e) => setOwnedFilter(e.target.value as OwnedFilter)}
          >
            <option value="all">すべて</option>
            <option value="owned">所持済のみ</option>
            <option value="unowned">未所持のみ</option>
            <option value="under4">4枚未満のみ</option>
            <option value="parallel">パラレルのみ</option>
          </select>
        </div>
        <div className="col-toggle-row">
          <button
            type="button"
            className={`col-pill-btn ${showVariants ? 'active' : ''}`}
            onClick={() => setShowVariants((v) => !v)}
          >
            {showVariants ? 'パラレル別表示 ON' : '通常版のみ'}
          </button>
          <button
            type="button"
            className={`col-pill-btn ${quickTapPlus ? 'active-green' : ''}`}
            onClick={() => setQuickTapPlus((v) => !v)}
          >
            {quickTapPlus ? '連続+1モード ON' : '連続+1モード'}
          </button>
          <button
            type="button"
            className={`col-pill-btn ${transferOpen ? 'active' : ''}`}
            onClick={() => setTransferOpen((v) => !v)}
          >
            書き出し/読込
          </button>
          <span className="col-result-count">{filteredTiles.length}件</span>
        </div>

        {transferOpen && (
          <div className="col-transfer-panel">
            <div className="col-transfer-hint">
              所持データはこの端末のブラウザに保存されます。PCとスマホ間で移すときは書き出し・読込を使ってください。
            </div>
            <textarea
              className="cm-textarea col-transfer-textarea"
              rows={4}
              placeholder='書き出しでJSONが出ます。読み込みたいJSONをここに貼ってください。'
              value={importText}
              onChange={(e) => setImportText(e.target.value)}
            />
            <div className="col-transfer-actions">
              <button type="button" className="btn-secondary cm-btn-sm" onClick={handleExport}>
                書き出し（コピー）
              </button>
              <button type="button" className="btn-primary cm-btn-sm" onClick={handleImport}>
                JSONから読み込み
              </button>
            </div>
          </div>
        )}
      </div>

      {/* カードグリッド */}
      <div className="col-grid-scroll">
        {loading ? (
          <div className="cm-empty">読み込み中...</div>
        ) : filteredTiles.length === 0 ? (
          <div className="cm-empty">該当するカードがありません</div>
        ) : (
          <div className="col-grid">
            {filteredTiles.map((t) => {
              const count = counts[t.managementNo] ?? 0;
              return (
                <div
                  key={t.managementNo}
                  className={`col-card ${count > 0 ? 'is-owned' : 'is-unowned'}`}
                >
                  <button
                    type="button"
                    className="col-card-img-btn"
                    onClick={() => {
                      if (quickTapPlus) {
                        updateCount(t.managementNo, 1);
                      } else {
                        setZoomTile(t);
                      }
                    }}
                    title={quickTapPlus ? 'タップで+1' : 'タップで拡大'}
                  >
                    <img
                      src={t.imageUrl}
                      alt={t.name}
                      className={`col-card-img ${t.type === 'CHANNEL' ? 'is-channel' : ''}`}
                      loading="lazy"
                      decoding="async"
                    />
                    {t.rarity && <span className="col-rarity-tag">{t.rarity}</span>}
                    {count > 0 && <span className="col-owned-badge">{count}</span>}
                  </button>

                  <div className="col-card-meta">
                    <span className="col-card-name">{t.name}</span>
                    <span className="col-card-id">{t.managementNo}</span>
                  </div>

                  <div className="col-stepper">
                    <button
                      type="button"
                      className="col-step-btn"
                      disabled={count === 0}
                      onClick={() => updateCount(t.managementNo, -1)}
                      aria-label="1枚減らす"
                    >
                      <IconMinus size={12} />
                    </button>
                    <span className="col-step-num">{count}</span>
                    <button
                      type="button"
                      className="col-step-btn is-plus"
                      onClick={() => updateCount(t.managementNo, 1)}
                      aria-label="1枚増やす"
                    >
                      <IconPlus size={12} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* 拡大プレビュー */}
      {zoomTile && (
        <div
          className="card-zoom-backdrop"
          onClick={() => setZoomTile(null)}
          role="dialog"
          aria-modal="true"
        >
          <div className="card-zoom-dialog" onClick={(e) => e.stopPropagation()}>
            <img
              src={zoomTile.fullImageUrl}
              alt={zoomTile.name}
              className={`card-zoom-img ${zoomTile.type === 'CHANNEL' ? 'is-channel' : ''}`}
              onClick={() => setZoomTile(null)}
            />
            <div className="card-zoom-caption">
              <strong>{zoomTile.name}</strong>
              <span>
                ({zoomTile.managementNo}
                {zoomTile.rarity ? ` / ${zoomTile.rarity}` : ''})
              </span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

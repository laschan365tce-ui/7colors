import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ABILITY_CATEGORY_LABELS,
  ABILITY_KEYWORD_LABELS,
  ABILITY_TIMING_LABELS,
  deriveSetCode,
  parseCardAbilitiesFromText,
  parseDeckRules,
  type AbilityCategory,
  type AbilityKeyword,
  type AbilityTiming,
  type CardAbility,
  type CardRecord,
  type EffectImplStatus,
} from '../engine/cardAbilities.ts';
import {
  CLASS_LABELS,
  type CardClass,
} from '../engine/types.ts';
import { AbilityLogicEditor } from './AbilityLogicEditor.tsx';
import { CollectionManagerView } from './CollectionManagerView.tsx';
import { ClassMarks, IconArrowLeft, IconClose } from './Icons.tsx';

export interface ManagedCardEntryDto {
  record: CardRecord;
  implStatus: EffectImplStatus;
  hasOfficialBase: boolean;
  isOverridden: boolean;
}

interface OfficialSyncSummaryDto {
  totalApiEntries: number;
  addedCards: { cardNumber: string; name: string; type: string; setCode: string }[];
  updatedCards: { cardNumber: string; name: string; setCode: string }[];
  downloadedImages: number;
  failedImages: string[];
  sets: string[];
}

interface CardManagerModalProps {
  onClose: () => void;
  onCardsUpdated: (cards: CardRecord[]) => void;
}

const COLOR_CODES = ['R', 'O', 'Y', 'G', 'B', 'I', 'V'] as const;
const CARD_CLASSES: CardClass[] = ['sol', 'luna', 'comet', 'stella'];
const CARD_TYPES: CardRecord['type'][] = ['LIVER', 'CHANNEL', 'EVENT', 'STAGE'];
const TIMING_OPTIONS = Object.keys(ABILITY_TIMING_LABELS) as AbilityTiming[];
const KEYWORD_OPTIONS = Object.keys(ABILITY_KEYWORD_LABELS) as AbilityKeyword[];
const CATEGORY_OPTIONS = Object.keys(ABILITY_CATEGORY_LABELS) as AbilityCategory[];

const IMPL_STATUS_LABELS: Record<EffectImplStatus, string> = {
  implemented: '実装済み',
  vanilla: 'バニラ',
  unimplemented: '未実装',
};

function createEmptyCard(): CardRecord {
  const num = `NJ-CUSTOM-${String(Date.now()).slice(-4)}`;
  return {
    cardNumber: num,
    setCode: 'CUSTOM',
    product: 'カスタムカード',
    rarity: 'N',
    type: 'LIVER',
    name: '新規カード',
    cardClass: 'sol',
    cardClasses: ['sol'],
    level: 1,
    power: 4000,
    colors: ['R'],
    triggerColors: [],
    tags: [],
    text: '',
    flavorText: '',
    illustrator: null,
    deckRules: {
      upperLimit: 4,
      limitedSameTag: false,
      limitedTag: null,
    },
    abilities: [],
    source: 'custom',
  };
}

function isMobileViewport(): boolean {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia('(max-width: 768px)').matches
  );
}

function getPreviewImageUrl(
  rec: CardRecord,
  cacheBust?: string,
  preferFull = false,
): string {
  const defaultVar = rec.variants?.find((v) => v.isDefault) ?? rec.variants?.[0];
  const mgmt = defaultVar?.managementNo || rec.cardNumber;
  const ext = rec.imageExt || 'png';
  if (!preferFull && !cacheBust && isMobileViewport()) {
    return `/cards_mobile/${mgmt}.webp`;
  }
  return `/cards/${mgmt}.${ext}${cacheBust ? `?t=${cacheBust}` : ''}`;
}

export function CardManagerModal({
  onClose,
  onCardsUpdated,
}: CardManagerModalProps) {
  const [entries, setEntries] = useState<ManagedCardEntryDto[]>([]);
  const [sets, setSets] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // フィルタ状態
  const [search, setSearch] = useState('');
  const [setFilter, setSetFilter] = useState<string>('all');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<
    'all' | EffectImplStatus | 'overridden'
  >('all');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');

  // 編集対象
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [isCreatingNew, setIsCreatingNew] = useState(false);
  const [mobileView, setMobileView] = useState<'list' | 'editor'>('list');
  const [managerTab, setManagerTab] = useState<'db' | 'collection'>('db');
  const [draft, setDraft] = useState<CardRecord | null>(null);
  const [tagsInput, setTagsInput] = useState('');
  const [imageBust, setImageBust] = useState<string>('');
  const [uploadingImage, setUploadingImage] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // 公式同期パネル
  const [syncPanelOpen, setSyncPanelOpen] = useState(false);
  const [syncUpdateExisting, setSyncUpdateExisting] = useState(false);
  const [syncDownloadImages, setSyncDownloadImages] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState<OfficialSyncSummaryDto | null>(null);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3500);
  };

  const applyCatalogPayload = (
    data: {
      cards?: CardRecord[];
      entries?: ManagedCardEntryDto[];
      sets?: string[];
    },
    preferredSelectId?: string | null,
  ) => {
    const nextEntries = data.entries ?? [];
    setEntries(nextEntries);
    setSets(data.sets ?? []);
    if (data.cards) {
      onCardsUpdated(data.cards);
    }
    const targetId = preferredSelectId ?? selectedId;
    if (targetId) {
      const found = nextEntries.find((e) => e.record.cardNumber === targetId);
      if (found) {
        selectEntry(found);
        return;
      }
    }
    if (nextEntries.length > 0 && !isCreatingNew) {
      selectEntry(nextEntries[0]!);
    }
  };

  const selectEntry = (entry: ManagedCardEntryDto, openEditorOnMobile = false) => {
    setIsCreatingNew(false);
    setSelectedId(entry.record.cardNumber);
    const cloned: CardRecord = JSON.parse(JSON.stringify(entry.record));
    setDraft(cloned);
    setTagsInput((cloned.tags ?? []).join(' '));
    setErrorMsg(null);
    if (openEditorOnMobile) {
      setMobileView('editor');
    }
  };

  const fetchCatalog = async (preferredId?: string | null) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/cards');
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'カード一覧の取得に失敗しました');
      }
      applyCatalogPayload(data, preferredId);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'サーバーに接続できません（npm run server を確認してください）',
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchCatalog();
  }, []);

  const stats = useMemo(() => {
    let implemented = 0;
    let unimplemented = 0;
    let vanilla = 0;
    let overridden = 0;
    for (const e of entries) {
      if (e.implStatus === 'implemented') implemented++;
      else if (e.implStatus === 'vanilla') vanilla++;
      else unimplemented++;
      if (e.isOverridden) overridden++;
    }
    return { total: entries.length, implemented, unimplemented, vanilla, overridden };
  }, [entries]);

  const filteredEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return entries.filter((e) => {
      const r = e.record;
      if (setFilter !== 'all' && r.setCode !== setFilter) return false;
      if (typeFilter !== 'all' && r.type !== typeFilter) return false;
      if (statusFilter === 'overridden') {
        if (!e.isOverridden) return false;
      } else if (statusFilter !== 'all' && e.implStatus !== statusFilter) {
        return false;
      }
      if (categoryFilter !== 'all') {
        const hasCat = (r.abilities ?? []).some((a) =>
          a.categories.includes(categoryFilter as AbilityCategory),
        );
        if (!hasCat) return false;
      }
      if (q) {
        const hay = `${r.cardNumber} ${r.name} ${r.text} ${(r.tags ?? []).join(' ')} ${r.illustrator ?? ''} ${r.product ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [entries, search, setFilter, typeFilter, statusFilter, categoryFilter]);

  const selectedEntry = useMemo(
    () => entries.find((e) => e.record.cardNumber === selectedId) ?? null,
    [entries, selectedId],
  );

  const handleStartCreate = () => {
    const fresh = createEmptyCard();
    setIsCreatingNew(true);
    setSelectedId(null);
    setDraft(fresh);
    setTagsInput('');
    setErrorMsg(null);
    setMobileView('editor');
  };

  const handleDuplicate = () => {
    if (!draft) return;
    const cloned: CardRecord = JSON.parse(JSON.stringify(draft));
    cloned.cardNumber = `${draft.cardNumber}-COPY`;
    cloned.setCode = 'CUSTOM';
    cloned.source = 'custom';
    cloned.variants = undefined;
    setIsCreatingNew(true);
    setSelectedId(null);
    setDraft(cloned);
    setTagsInput((cloned.tags ?? []).join(' '));
    showToast('カードを複製しました。カード番号を調整して保存してください。');
  };

  const handleAutoParseAbilities = () => {
    if (!draft) return;
    const parsedAbilities = parseCardAbilitiesFromText(draft.text, draft.type);
    const parsedRules = parseDeckRules(
      draft.text,
      draft.rarity,
      draft.deckRules?.upperLimit,
    );
    const triggerColors = Array.from(
      new Set(
        parsedAbilities.flatMap((a) => a.triggerColors ?? []),
      ),
    );
    setDraft({
      ...draft,
      abilities: parsedAbilities,
      deckRules: parsedRules,
      triggerColors:
        draft.type === 'CHANNEL' && triggerColors.length > 0
          ? triggerColors
          : draft.triggerColors,
    });
    showToast(`効果ブロックを ${parsedAbilities.length} 件解析しました`);
  };

  const handleSave = async () => {
    if (!draft) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const tags = tagsInput
        .split(/[\s,、]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      const classes =
        draft.cardClasses && draft.cardClasses.length > 0
          ? draft.cardClasses
          : [draft.cardClass];
      const payload: CardRecord = {
        ...draft,
        cardNumber: draft.cardNumber.trim(),
        setCode: draft.setCode.trim() || deriveSetCode(draft.cardNumber),
        cardClass: classes[0] ?? 'sol',
        cardClasses: classes.length > 1 ? classes : undefined,
        tags,
      };
      const res = await fetch('/api/cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'upsert', card: payload }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '保存に失敗しました');
      }
      setIsCreatingNew(false);
      applyCatalogPayload(data, payload.cardNumber);
      showToast(`${payload.cardNumber} を保存しました`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '保存エラー');
    } finally {
      setSaving(false);
    }
  };

  const handleResetToOfficial = async () => {
    if (!selectedEntry?.hasOfficialBase) return;
    if (
      !window.confirm(
        `${selectedEntry.record.cardNumber} の手動編集を取り消して公式データに戻しますか？`,
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'reset',
          cardNumber: selectedEntry.record.cardNumber,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || 'リセット失敗');
      applyCatalogPayload(data, selectedEntry.record.cardNumber);
      showToast('公式データに戻しました');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'リセットエラー');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!draft || isCreatingNew) return;
    if (
      !window.confirm(
        `${draft.cardNumber}（${draft.name}）を削除（非表示）にしますか？`,
      )
    ) {
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/cards', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'delete',
          cardNumber: draft.cardNumber,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '削除失敗');
      setSelectedId(null);
      setDraft(null);
      applyCatalogPayload(data, null);
      showToast(`${draft.cardNumber} を削除しました`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '削除エラー');
    } finally {
      setSaving(false);
    }
  };

  const handleImageFileChange = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = e.target.files?.[0];
    if (!file || !draft) return;
    e.target.value = '';
    setUploadingImage(true);
    setErrorMsg(null);
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ''));
        reader.onerror = () => reject(new Error('ファイルの読み込みに失敗しました'));
        reader.readAsDataURL(file);
      });
      const defaultVar =
        draft.variants?.find((v) => v.isDefault) ?? draft.variants?.[0];
      const mgmtNo = defaultVar?.managementNo || draft.cardNumber.trim();
      const res = await fetch('/api/cards/upload-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ managementNo: mgmtNo, dataUrl }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) throw new Error(data.error || '画像アップロード失敗');
      setDraft((prev) => (prev ? { ...prev, imageExt: data.ext } : prev));
      setImageBust(String(Date.now()));
      showToast(`画像 (${data.fileName}) をアップロードしました。「保存」で反映されます。`);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '画像アップロードエラー');
    } finally {
      setUploadingImage(false);
    }
  };

  const handleSyncOfficial = async () => {
    setSyncing(true);
    setErrorMsg(null);
    setSyncResult(null);
    try {
      const res = await fetch('/api/cards/sync-official', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          updateExisting: syncUpdateExisting,
          downloadImages: syncDownloadImages,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        throw new Error(data.error || '公式同期に失敗しました');
      }
      setSyncResult(data.summary);
      applyCatalogPayload(data, selectedId);
      setImageBust(String(Date.now()));
      showToast(
        `同期完了：新規 ${data.summary.addedCards.length}件 / 更新 ${data.summary.updatedCards.length}件 / 画像DL ${data.summary.downloadedImages}枚`,
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '公式同期エラー');
    } finally {
      setSyncing(false);
    }
  };

  const toggleClass = (cls: CardClass) => {
    if (!draft) return;
    const current =
      draft.cardClasses && draft.cardClasses.length > 0
        ? draft.cardClasses
        : [draft.cardClass];
    const exists = current.includes(cls);
    const next = exists
      ? current.filter((c) => c !== cls)
      : [...current, cls];
    if (next.length === 0) return;
    setDraft({ ...draft, cardClass: next[0]!, cardClasses: next });
  };

  const toggleCodeArray = (
    field: 'colors' | 'triggerColors',
    code: string,
  ) => {
    if (!draft) return;
    const cur = draft[field] ?? [];
    const next = cur.includes(code)
      ? cur.filter((c) => c !== code)
      : [...cur, code];
    setDraft({ ...draft, [field]: next });
  };

  const updateAbility = (idx: number, patch: Partial<CardAbility>) => {
    if (!draft) return;
    const next = (draft.abilities ?? []).map((ab, i) =>
      i === idx ? { ...ab, ...patch } : ab,
    );
    setDraft({ ...draft, abilities: next });
  };

  const addAbility = () => {
    if (!draft) return;
    const cur = draft.abilities ?? [];
    const next: CardAbility = {
      id: `ab${cur.length + 1}`,
      blockIndex: cur.length,
      timing: draft.type === 'EVENT' ? 'event' : 'on_play',
      oncePerTurn: false,
      keywords: [],
      categories: [],
    };
    setDraft({ ...draft, abilities: [...cur, next] });
  };

  const removeAbility = (idx: number) => {
    if (!draft) return;
    const next = (draft.abilities ?? [])
      .filter((_, i) => i !== idx)
      .map((ab, i) => ({ ...ab, id: `ab${i + 1}`, blockIndex: i }));
    setDraft({ ...draft, abilities: next });
  };

  return (
    <div className="cm-overlay">
      <div className="cm-shell" data-mobile-view={mobileView}>
        {/* ヘッダー */}
        <header className="cm-header">
          <div className="cm-header-left">
            <div className="cm-title-row">
              {managerTab === 'db' && mobileView === 'editor' && (
                <button
                  type="button"
                  className="btn-secondary cm-btn-icon cm-mobile-back"
                  onClick={() => setMobileView('list')}
                  aria-label="一覧へ戻る"
                  title="一覧へ戻る"
                >
                  <IconArrowLeft size={16} />
                </button>
              )}
              <h2 className="cm-title">カード管理</h2>
            </div>
            {managerTab === 'db' && (
            <div className="cm-stats">
              <span className="cm-stat-chip">計 {stats.total}</span>
              <span className="cm-stat-chip ok">実装済 {stats.implemented}</span>
              <span className="cm-stat-chip muted">バニラ {stats.vanilla}</span>
              <span className="cm-stat-chip warn">未実装 {stats.unimplemented}</span>
              {stats.overridden > 0 && (
                <span className="cm-stat-chip custom">
                  カスタム {stats.overridden}
                </span>
              )}
            </div>
            )}
          </div>
          <div className="cm-header-actions">
            {managerTab === 'db' && (
              <>
                <button
                  type="button"
                  className="btn-secondary cm-btn"
                  onClick={() => setSyncPanelOpen((v) => !v)}
                >
                  公式DB同期
                </button>
                <button
                  type="button"
                  className="btn-primary cm-btn"
                  onClick={handleStartCreate}
                >
                  ＋ 新規カード
                </button>
              </>
            )}
            <button
              type="button"
              className="btn-secondary cm-btn-icon"
              onClick={onClose}
              aria-label="閉じる"
            >
              <IconClose size={18} />
            </button>
          </div>
        </header>

        {/* モード切替タブ（効果・DB管理 / 所持管理） */}
        <nav className="cm-mode-tabs" role="tablist" aria-label="カード管理モード">
          <button
            type="button"
            role="tab"
            aria-selected={managerTab === 'db'}
            className={`cm-mode-tab ${managerTab === 'db' ? 'is-active' : ''}`}
            onClick={() => setManagerTab('db')}
          >
            効果・DB管理
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={managerTab === 'collection'}
            className={`cm-mode-tab ${managerTab === 'collection' ? 'is-active' : ''}`}
            onClick={() => setManagerTab('collection')}
          >
            所持管理（リアル）
          </button>
        </nav>

        {managerTab === 'collection' ? (
          <CollectionManagerView
            entries={entries}
            sets={sets}
            loading={loading}
          />
        ) : (
        <>

        {/* トースト / エラー */}
        {toastMsg && <div className="cm-banner cm-banner-ok">{toastMsg}</div>}
        {errorMsg && <div className="cm-banner cm-banner-err">{errorMsg}</div>}

        {/* 公式同期パネル */}
        {syncPanelOpen && (
          <section className="cm-sync-panel">
            <div className="cm-sync-controls">
              <div className="cm-sync-desc">
                <strong>タカラトミー公式カードDBから同期</strong>
                <span>
                  公式マスター（<code>data/cards/official/*.json</code>）のみ更新し、手動編集（<code>custom.json</code>）は保持されます。
                </span>
              </div>
              <label className="cm-check">
                <input
                  type="checkbox"
                  checked={syncUpdateExisting}
                  onChange={(e) => setSyncUpdateExisting(e.target.checked)}
                />
                既存公式カードのテキスト・情報も最新化
              </label>
              <label className="cm-check">
                <input
                  type="checkbox"
                  checked={syncDownloadImages}
                  onChange={(e) => setSyncDownloadImages(e.target.checked)}
                />
                不足画像を自動ダウンロード
              </label>
              <button
                type="button"
                className="btn-primary cm-btn"
                disabled={syncing}
                onClick={handleSyncOfficial}
              >
                {syncing ? '同期中...' : '今すぐ同期を実行'}
              </button>
            </div>
            {syncResult && (
              <div className="cm-sync-result">
                <div>
                  公式API取得: {syncResult.totalApiEntries}件 / 新規追加:{' '}
                  <strong>{syncResult.addedCards.length}</strong>件 / 更新:{' '}
                  <strong>{syncResult.updatedCards.length}</strong>件 / 画像DL:{' '}
                  <strong>{syncResult.downloadedImages}</strong>枚
                  {syncResult.failedImages.length > 0 && (
                    <span className="cm-text-warn">
                      （画像失敗: {syncResult.failedImages.length}件）
                    </span>
                  )}
                </div>
                {syncResult.addedCards.length > 0 && (
                  <div className="cm-sync-added-list">
                    追加カード:{' '}
                    {syncResult.addedCards
                      .slice(0, 12)
                      .map((c) => `${c.cardNumber} ${c.name}`)
                      .join(' / ')}
                    {syncResult.addedCards.length > 12 &&
                      ` ほか${syncResult.addedCards.length - 12}件`}
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* メイン2ペイン */}
        <div className="cm-body">
          {/* 左ペイン：検索＋一覧 */}
          <aside className="cm-sidebar">
            <div className="cm-filters">
              <input
                type="text"
                className="cm-input"
                placeholder="番号・名前・テキスト・タグで検索..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              <div className="cm-filter-row">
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
                  value={typeFilter}
                  onChange={(e) => setTypeFilter(e.target.value)}
                >
                  <option value="all">全タイプ</option>
                  {CARD_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {t}
                    </option>
                  ))}
                </select>
              </div>
              <div className="cm-filter-row">
                <select
                  className="cm-select"
                  value={statusFilter}
                  onChange={(e) =>
                    setStatusFilter(
                      e.target.value as 'all' | EffectImplStatus | 'overridden',
                    )
                  }
                >
                  <option value="all">全ステータス</option>
                  <option value="implemented">実装済み</option>
                  <option value="unimplemented">未実装</option>
                  <option value="vanilla">バニラ</option>
                  <option value="overridden">カスタム編集あり</option>
                </select>
                <select
                  className="cm-select"
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                >
                  <option value="all">全効果カテゴリ</option>
                  {CATEGORY_OPTIONS.map((c) => (
                    <option key={c} value={c}>
                      {ABILITY_CATEGORY_LABELS[c]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="cm-filter-count">
                表示中: {filteredEntries.length} / {entries.length} 件
              </div>
            </div>

            <div className="cm-list">
              {loading ? (
                <div className="cm-empty">読み込み中...</div>
              ) : filteredEntries.length === 0 ? (
                <div className="cm-empty">該当するカードがありません</div>
              ) : (
                filteredEntries.map((entry) => {
                  const r = entry.record;
                  const active =
                    !isCreatingNew && selectedId === r.cardNumber;
                  return (
                    <button
                      key={r.cardNumber}
                      type="button"
                      className={`cm-list-item ${active ? 'active' : ''}`}
                      onClick={() => selectEntry(entry, true)}
                    >
                      <img
                        src={getPreviewImageUrl(r, imageBust)}
                        alt={r.name}
                        className="cm-list-thumb"
                        loading="lazy"
                        decoding="async"
                      />
                      <div className="cm-list-info">
                        <div className="cm-list-top">
                          <span className="cm-list-id">{r.cardNumber}</span>
                          <span className={`cm-badge status-${entry.implStatus}`}>
                            {IMPL_STATUS_LABELS[entry.implStatus]}
                          </span>
                          {entry.isOverridden && (
                            <span className="cm-badge custom">編集済</span>
                          )}
                        </div>
                        <div className="cm-list-name">{r.name}</div>
                        <div className="cm-list-sub">
                          {r.type}
                          {r.level !== null ? ` / Lv.${r.level}` : ''}
                          {r.power !== null ? ` / ${r.power}` : ''}
                          {r.abilities.length > 0
                            ? ` / 効果${r.abilities.length}`
                            : ''}
                        </div>
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </aside>

          {/* 右ペイン：編集フォーム */}
          <main className="cm-editor">
            {!draft ? (
              <div className="cm-empty">
                左の一覧からカードを選択するか、「＋ 新規カード」を押してください。
              </div>
            ) : (
              <div className="cm-editor-scroll">
                {/* アクションバー */}
                <div className="cm-editor-top">
                  <div className="cm-preview-col">
                    <img
                      src={getPreviewImageUrl(draft, imageBust, true)}
                      alt={draft.name}
                      className="cm-preview-img"
                    />
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept="image/png,image/webp,image/jpeg"
                      style={{ display: 'none' }}
                      onChange={handleImageFileChange}
                    />
                    <button
                      type="button"
                      className="btn-secondary cm-btn-sm"
                      disabled={uploadingImage || !draft.cardNumber.trim()}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {uploadingImage ? '送信中...' : '画像を差し替え'}
                    </button>
                  </div>

                  <div className="cm-editor-head-fields">
                    <div className="cm-editor-actions">
                      <button
                        type="button"
                        className="btn-primary cm-btn"
                        disabled={saving}
                        onClick={handleSave}
                      >
                        {saving ? '保存中...' : '保存'}
                      </button>
                      <button
                        type="button"
                        className="btn-secondary cm-btn"
                        onClick={handleDuplicate}
                      >
                        複製して新規作成
                      </button>
                      {selectedEntry?.isOverridden &&
                        selectedEntry.hasOfficialBase && (
                          <button
                            type="button"
                            className="btn-secondary cm-btn"
                            disabled={saving}
                            onClick={handleResetToOfficial}
                          >
                            公式に戻す
                          </button>
                        )}
                      {!isCreatingNew && (
                        <button
                          type="button"
                          className="btn-danger cm-btn"
                          disabled={saving}
                          onClick={handleDelete}
                        >
                          削除
                        </button>
                      )}
                    </div>

                    <div className="cm-grid-3">
                      <label className="cm-field">
                        <span>カード番号 *</span>
                        <input
                          className="cm-input"
                          value={draft.cardNumber}
                          disabled={!isCreatingNew}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              cardNumber: e.target.value,
                              setCode: deriveSetCode(e.target.value),
                            })
                          }
                        />
                      </label>
                      <label className="cm-field">
                        <span>弾コード (setCode)</span>
                        <input
                          className="cm-input"
                          value={draft.setCode}
                          onChange={(e) =>
                            setDraft({ ...draft, setCode: e.target.value })
                          }
                        />
                      </label>
                      <label className="cm-field">
                        <span>レアリティ</span>
                        <input
                          className="cm-input"
                          value={draft.rarity}
                          onChange={(e) =>
                            setDraft({ ...draft, rarity: e.target.value })
                          }
                        />
                      </label>
                    </div>

                    <div className="cm-grid-2">
                      <label className="cm-field">
                        <span>カード名 *</span>
                        <input
                          className="cm-input"
                          value={draft.name}
                          onChange={(e) =>
                            setDraft({ ...draft, name: e.target.value })
                          }
                        />
                      </label>
                      <label className="cm-field">
                        <span>収録商品</span>
                        <input
                          className="cm-input"
                          value={draft.product}
                          onChange={(e) =>
                            setDraft({ ...draft, product: e.target.value })
                          }
                        />
                      </label>
                    </div>

                    <div className="cm-grid-4">
                      <label className="cm-field">
                        <span>タイプ</span>
                        <select
                          className="cm-select"
                          value={draft.type}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              type: e.target.value as CardRecord['type'],
                            })
                          }
                        >
                          {CARD_TYPES.map((t) => (
                            <option key={t} value={t}>
                              {t}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label className="cm-field">
                        <span>レベル</span>
                        <input
                          type="number"
                          className="cm-input"
                          value={draft.level ?? ''}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              level:
                                e.target.value === ''
                                  ? null
                                  : Number(e.target.value),
                            })
                          }
                        />
                      </label>
                      <label className="cm-field">
                        <span>パワー</span>
                        <input
                          type="number"
                          step={500}
                          className="cm-input"
                          value={draft.power ?? ''}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              power:
                                e.target.value === ''
                                  ? null
                                  : Number(e.target.value),
                            })
                          }
                        />
                      </label>
                      <label className="cm-field">
                        <span>イラストレーター</span>
                        <input
                          className="cm-input"
                          value={draft.illustrator ?? ''}
                          onChange={(e) =>
                            setDraft({
                              ...draft,
                              illustrator: e.target.value || null,
                            })
                          }
                        />
                      </label>
                    </div>
                  </div>
                </div>

                {/* クラス・カラー・タグ */}
                <section className="cm-section">
                  <div className="cm-grid-2">
                    <div className="cm-field">
                      <span>クラス（複数選択可）</span>
                      <div className="cm-chips">
                        {CARD_CLASSES.map((cls) => {
                          const active = (
                            draft.cardClasses && draft.cardClasses.length > 0
                              ? draft.cardClasses
                              : [draft.cardClass]
                          ).includes(cls);
                          return (
                            <button
                              key={cls}
                              type="button"
                              className={`cm-chip ${active ? 'active' : ''}`}
                              onClick={() => toggleClass(cls)}
                              title={CLASS_LABELS[cls]}
                              aria-label={CLASS_LABELS[cls]}
                            >
                              <ClassMarks classes={[cls]} size={13} inheritColor={active} />
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="cm-field">
                      <span>タグ（スペースまたはカンマ区切り）</span>
                      <input
                        className="cm-input"
                        placeholder="#弾丸 #JK ..."
                        value={tagsInput}
                        onChange={(e) => setTagsInput(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="cm-grid-2" style={{ marginTop: 10 }}>
                    <div className="cm-field">
                      <span>カラー</span>
                      <div className="cm-chips">
                        {COLOR_CODES.map((code) => (
                          <button
                            key={code}
                            type="button"
                            className={`cm-chip ${(draft.colors ?? []).includes(code) ? 'active' : ''}`}
                            onClick={() => toggleCodeArray('colors', code)}
                          >
                            {code}
                          </button>
                        ))}
                      </div>
                    </div>
                    <div className="cm-field">
                      <span>トリガーカラー（CHANNEL）</span>
                      <div className="cm-chips">
                        {COLOR_CODES.map((code) => (
                          <button
                            key={code}
                            type="button"
                            className={`cm-chip ${(draft.triggerColors ?? []).includes(code) ? 'active' : ''}`}
                            onClick={() =>
                              toggleCodeArray('triggerColors', code)
                            }
                          >
                            {code}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                </section>

                {/* デッキ制限 */}
                <section className="cm-section">
                  <div className="cm-section-title">デッキ構築制限</div>
                  <div className="cm-grid-3">
                    <label className="cm-field">
                      <span>デッキ上限枚数</span>
                      <input
                        type="number"
                        min={1}
                        max={4}
                        className="cm-input"
                        value={draft.deckRules?.upperLimit ?? 4}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            deckRules: {
                              ...(draft.deckRules ?? {
                                upperLimit: 4,
                                limitedSameTag: false,
                                limitedTag: null,
                              }),
                              upperLimit: Math.max(
                                1,
                                Math.min(4, Number(e.target.value) || 4),
                              ),
                            },
                          })
                        }
                      />
                    </label>
                    <label className="cm-field">
                      <span>特定タグ限定（例: #学園）</span>
                      <input
                        className="cm-input"
                        value={draft.deckRules?.limitedTag ?? ''}
                        placeholder="なし"
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            deckRules: {
                              ...(draft.deckRules ?? {
                                upperLimit: 4,
                                limitedSameTag: false,
                                limitedTag: null,
                              }),
                              limitedTag: e.target.value.trim() || null,
                            },
                          })
                        }
                      />
                    </label>
                    <label
                      className="cm-check"
                      style={{ alignSelf: 'end', paddingBottom: 8 }}
                    >
                      <input
                        type="checkbox"
                        checked={Boolean(draft.deckRules?.limitedSameTag)}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            deckRules: {
                              ...(draft.deckRules ?? {
                                upperLimit: 4,
                                limitedSameTag: false,
                                limitedTag: null,
                              }),
                              limitedSameTag: e.target.checked,
                            },
                          })
                        }
                      />
                      【限定:同じ#】
                    </label>
                  </div>
                </section>

                {/* テキスト原文 */}
                <section className="cm-section">
                  <div className="cm-section-head">
                    <span className="cm-section-title">カードテキスト原文</span>
                    <button
                      type="button"
                      className="btn-secondary cm-btn-sm"
                      onClick={handleAutoParseAbilities}
                    >
                      テキストから効果ブロック自動解析
                    </button>
                  </div>
                  <textarea
                    className="cm-textarea"
                    rows={4}
                    value={draft.text}
                    onChange={(e) =>
                      setDraft({ ...draft, text: e.target.value })
                    }
                    placeholder="■【登場時】..."
                  />
                  <label className="cm-field" style={{ marginTop: 8 }}>
                    <span>フレーバーテキスト</span>
                    <textarea
                      className="cm-textarea"
                      rows={2}
                      value={draft.flavorText ?? ''}
                      onChange={(e) =>
                        setDraft({ ...draft, flavorText: e.target.value })
                      }
                    />
                  </label>
                </section>

                {/* 効果ブロック（abilities[]） */}
                <section className="cm-section">
                  <div className="cm-section-head">
                    <span className="cm-section-title">
                      効果ブロック構造（abilities: {(draft.abilities ?? []).length}件）
                    </span>
                    <button
                      type="button"
                      className="btn-secondary cm-btn-sm"
                      onClick={addAbility}
                    >
                      ＋ 効果ブロックを追加
                    </button>
                  </div>

                  {(draft.abilities ?? []).length === 0 ? (
                    <div className="cm-ability-empty">
                      効果ブロックなし（バニラカード）
                    </div>
                  ) : (
                    <div className="cm-ability-list">
                      {(draft.abilities ?? []).map((ab, idx) => (
                        <div key={ab.id} className="cm-ability-card">
                          <div className="cm-ability-head">
                            <strong>効果 #{idx + 1}</strong>
                            <select
                              className="cm-select cm-select-sm"
                              value={ab.timing}
                              onChange={(e) =>
                                updateAbility(idx, {
                                  timing: e.target.value as AbilityTiming,
                                })
                              }
                            >
                              {TIMING_OPTIONS.map((t) => (
                                <option key={t} value={t}>
                                  {ABILITY_TIMING_LABELS[t]}
                                </option>
                              ))}
                            </select>
                            <label className="cm-check">
                              <input
                                type="checkbox"
                                checked={ab.oncePerTurn}
                                onChange={(e) =>
                                  updateAbility(idx, {
                                    oncePerTurn: e.target.checked,
                                  })
                                }
                              />
                              ターン1回
                            </label>
                            <button
                              type="button"
                              className="btn-danger cm-btn-xs"
                              style={{ marginLeft: 'auto' }}
                              onClick={() => removeAbility(idx)}
                            >
                              削除
                            </button>
                          </div>

                          {ab.timing === 'trigger' && (
                            <div className="cm-ability-row">
                              <span className="cm-ability-label">トリガー色:</span>
                              <div className="cm-chips">
                                {COLOR_CODES.map((code) => {
                                  const cur = ab.triggerColors ?? [];
                                  const active = cur.includes(code);
                                  return (
                                    <button
                                      key={code}
                                      type="button"
                                      className={`cm-chip ${active ? 'active' : ''}`}
                                      onClick={() =>
                                        updateAbility(idx, {
                                          triggerColors: active
                                            ? cur.filter((c) => c !== code)
                                            : [...cur, code],
                                        })
                                      }
                                    >
                                      {code}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}

                          <div className="cm-ability-row">
                            <span className="cm-ability-label">キーワード:</span>
                            <div className="cm-chips">
                              {KEYWORD_OPTIONS.map((kw) => {
                                const active = ab.keywords.includes(kw);
                                return (
                                  <button
                                    key={kw}
                                    type="button"
                                    className={`cm-chip ${active ? 'active' : ''}`}
                                    onClick={() =>
                                      updateAbility(idx, {
                                        keywords: active
                                          ? ab.keywords.filter((k) => k !== kw)
                                          : [...ab.keywords, kw],
                                      })
                                    }
                                  >
                                    {ABILITY_KEYWORD_LABELS[kw]}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <div className="cm-ability-row">
                            <span className="cm-ability-label">カテゴリ:</span>
                            <div className="cm-chips">
                              {CATEGORY_OPTIONS.map((cat) => {
                                const active = ab.categories.includes(cat);
                                return (
                                  <button
                                    key={cat}
                                    type="button"
                                    className={`cm-chip ${active ? 'active' : ''}`}
                                    onClick={() =>
                                      updateAbility(idx, {
                                        categories: active
                                          ? ab.categories.filter((c) => c !== cat)
                                          : [...ab.categories, cat],
                                      })
                                    }
                                  >
                                    {ABILITY_CATEGORY_LABELS[cat]}
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          <AbilityLogicEditor
                            ability={ab}
                            onChange={(patch) => updateAbility(idx, patch)}
                          />
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}
          </main>
        </div>
        </>
        )}
      </div>
    </div>
  );
}

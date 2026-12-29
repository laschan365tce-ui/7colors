import { DEFAULT_BGM_TRACKS } from './defaultBgmTracks.ts';
import { playProceduralSe, type SeId } from './seSynth.ts';
import {
  fetchYouTubeMeta,
  getYouTubeThumbnail,
  parseYouTubeInput,
  YouTubeAudioController,
  type YouTubePlaybackState,
  type YouTubeTrack,
} from './youtubePlayer.ts';

export type { SeId, YouTubePlaybackState, YouTubeTrack };

export type BgmSource = 'default' | 'custom' | 'off';
export type RepeatMode = 'all' | 'one';

export interface SoundSettings {
  muted: boolean;
  bgmVolume: number; // 0.0 - 1.0
  seVolume: number; // 0.0 - 1.0
  bgmSource: BgmSource;
  repeatMode: RepeatMode;
  shuffle: boolean;
}

export interface MusicPlayerState {
  bgmSource: BgmSource;
  repeatMode: RepeatMode;
  shuffle: boolean;
  defaultTracks: YouTubeTrack[];
  customTracks: YouTubeTrack[];
  tracks: YouTubeTrack[]; // 現在アクティブなモードのリスト
  currentTrackIndex: number;
  playbackState: YouTubePlaybackState;
  nowPlayingTitle: string;
  nowPlayingAuthor: string;
  nowPlayingThumbnail?: string;
  nowPlayingUrl?: string;
  currentTime: number;
  duration: number;
  errorMessage: string | null;
  isPlaying: boolean;
}

const STORAGE_KEY = '7colors_sound_settings_v1';
const CUSTOM_PLAYLIST_STORAGE_KEY = '7colors_yt_custom_playlist_v1';

const DEFAULT_SETTINGS: SoundSettings = {
  muted: false,
  bgmVolume: 0.35,
  seVolume: 0.65,
  bgmSource: 'default',
  repeatMode: 'all',
  shuffle: true,
};

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0));
}

function buildShuffledIndices(length: number, excludeIndex?: number): number[] {
  const arr: number[] = [];
  for (let i = 0; i < length; i++) {
    if (i !== excludeIndex) arr.push(i);
  }
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [arr[i], arr[j]] = [arr[j]!, arr[i]!];
  }
  return arr;
}

function loadSettings(): SoundSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<SoundSettings>;
    const bgmSource: BgmSource =
      parsed.bgmSource === 'default' ||
      parsed.bgmSource === 'custom' ||
      parsed.bgmSource === 'off'
        ? parsed.bgmSource
        : 'default';
    const repeatMode: RepeatMode =
      parsed.repeatMode === 'one' || parsed.repeatMode === 'all'
        ? parsed.repeatMode
        : DEFAULT_SETTINGS.repeatMode;
    return {
      muted: Boolean(parsed.muted),
      bgmVolume: clamp01(parsed.bgmVolume ?? DEFAULT_SETTINGS.bgmVolume),
      seVolume: clamp01(parsed.seVolume ?? DEFAULT_SETTINGS.seVolume),
      bgmSource,
      repeatMode,
      shuffle:
        typeof parsed.shuffle === 'boolean'
          ? parsed.shuffle
          : DEFAULT_SETTINGS.shuffle,
    };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

function saveSettings(s: SoundSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    // ignore storage errors
  }
}

interface PersistedPlaylist {
  tracks: YouTubeTrack[];
  currentTrackIndex: number;
}

function loadCustomPlaylist(): PersistedPlaylist {
  try {
    const raw = localStorage.getItem(CUSTOM_PLAYLIST_STORAGE_KEY);
    if (!raw) return { tracks: [], currentTrackIndex: -1 };
    const parsed = JSON.parse(raw) as Partial<PersistedPlaylist>;
    const tracks = Array.isArray(parsed.tracks)
      ? parsed.tracks.filter(
          (t): t is YouTubeTrack =>
            Boolean(t) &&
            typeof t.id === 'string' &&
            typeof t.url === 'string' &&
            typeof t.title === 'string' &&
            (t.kind === 'video' || t.kind === 'playlist'),
        )
      : [];
    const idx =
      typeof parsed.currentTrackIndex === 'number' &&
      parsed.currentTrackIndex >= 0 &&
      parsed.currentTrackIndex < tracks.length
        ? parsed.currentTrackIndex
        : tracks.length > 0
          ? 0
          : -1;
    return { tracks, currentTrackIndex: idx };
  } catch {
    return { tracks: [], currentTrackIndex: -1 };
  }
}

function saveCustomPlaylist(
  tracks: YouTubeTrack[],
  currentTrackIndex: number,
): void {
  try {
    localStorage.setItem(
      CUSTOM_PLAYLIST_STORAGE_KEY,
      JSON.stringify({ tracks, currentTrackIndex }),
    );
  } catch {
    // ignore storage errors
  }
}

class SoundManager {
  private settings: SoundSettings = loadSettings();
  private listeners = new Set<(s: SoundSettings) => void>();
  private playerListeners = new Set<(state: MusicPlayerState) => void>();
  private ctx: AudioContext | null = null;

  // プレイリスト（デフォルト固定25曲 & カスタム別枠）
  private readonly defaultTracks: YouTubeTrack[] = DEFAULT_BGM_TRACKS.map((t) => ({
    ...t,
  }));
  private defaultTrackIndex = 0;
  private customTracks: YouTubeTrack[] = [];
  private customTrackIndex = -1;

  // シャッフル再生キュー＆履歴
  private shuffleQueue: number[] = [];
  private playHistory: number[] = [];

  // YouTube BGMプレイヤー状態
  private ytPlaybackState: YouTubePlaybackState = 'idle';
  private ytLoadedTrackId: string | null = null;
  private ytLiveTitle = '';
  private ytLiveAuthor = '';
  private ytLiveVideoId: string | undefined;
  private ytCurrentTime = 0;
  private ytDuration = 0;
  private ytErrorMessage: string | null = null;
  private ytController: YouTubeAudioController;

  constructor() {
    const savedCustom = loadCustomPlaylist();
    this.customTracks = savedCustom.tracks;
    this.customTrackIndex = savedCustom.currentTrackIndex;

    // デフォルト曲は起動時にランダムな曲からスタート
    if (this.defaultTracks.length > 0) {
      this.defaultTrackIndex = this.settings.shuffle
        ? Math.floor(Math.random() * this.defaultTracks.length)
        : 0;
    }

    this.ytController = new YouTubeAudioController({
      onStateChange: (state) => this.handleYouTubeState(state),
      onMetaUpdate: (meta) => this.handleYouTubeMeta(meta),
      onProgress: (cur, dur) => {
        if (
          Math.abs(cur - this.ytCurrentTime) >= 0.4 ||
          Math.abs(dur - this.ytDuration) >= 0.5
        ) {
          this.ytCurrentTime = cur;
          this.ytDuration = dur;
          this.emitPlayer();
        }
      },
      onError: (message) => {
        this.ytErrorMessage = message;
        this.emitPlayer();
      },
    });
    this.ytController.setVolume(this.settings.bgmVolume, this.settings.muted);

    if (typeof window !== 'undefined') {
      const unlock = () => {
        this.ensureContext();
        if (this.ctx && this.ctx.state === 'suspended') {
          this.ctx.resume().catch(() => {});
        }
        if (
          this.settings.bgmSource !== 'off' &&
          this.getActiveIndex() >= 0 &&
          this.ytPlaybackState === 'idle' &&
          !this.ytLoadedTrackId
        ) {
          this.loadCurrentTrack(true);
        }
        window.removeEventListener('pointerdown', unlock);
        window.removeEventListener('keydown', unlock);
      };
      window.addEventListener('pointerdown', unlock, { passive: true });
      window.addEventListener('keydown', unlock, { passive: true });
    }
  }

  private getActiveTracks(): YouTubeTrack[] {
    if (this.settings.bgmSource === 'default') return this.defaultTracks;
    if (this.settings.bgmSource === 'custom') return this.customTracks;
    return [];
  }

  private getActiveIndex(): number {
    if (this.settings.bgmSource === 'default') return this.defaultTrackIndex;
    if (this.settings.bgmSource === 'custom') return this.customTrackIndex;
    return -1;
  }

  private setActiveIndex(idx: number): void {
    if (this.settings.bgmSource === 'default') {
      this.defaultTrackIndex = idx;
    } else if (this.settings.bgmSource === 'custom') {
      this.customTrackIndex = idx;
      saveCustomPlaylist(this.customTracks, this.customTrackIndex);
    }
  }

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  getSettings(): SoundSettings {
    return { ...this.settings };
  }

  subscribe(fn: (s: SoundSettings) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    const snap = this.getSettings();
    for (const fn of this.listeners) fn(snap);
    this.emitPlayer();
  }

  getPlayerState(): MusicPlayerState {
    const activeTracks = this.getActiveTracks();
    const activeIndex = this.getActiveIndex();
    const activeTrack = activeIndex >= 0 ? activeTracks[activeIndex] : undefined;

    if (this.settings.bgmSource === 'off') {
      return {
        bgmSource: 'off',
        repeatMode: this.settings.repeatMode,
        shuffle: this.settings.shuffle,
        defaultTracks: this.defaultTracks,
        customTracks: [...this.customTracks],
        tracks: [],
        currentTrackIndex: -1,
        playbackState: 'idle',
        nowPlayingTitle: 'BGM オフ',
        nowPlayingAuthor: 'クリックして設定',
        currentTime: 0,
        duration: 0,
        errorMessage: null,
        isPlaying: false,
      };
    }

    const emptyTitle =
      this.settings.bgmSource === 'custom'
        ? 'カスタムBGM 未登録'
        : 'BGM 待機中';
    const title =
      this.ytLiveTitle ||
      activeTrack?.title ||
      (activeTracks.length === 0 ? emptyTitle : '読み込み中...');
    const author = this.ytLiveAuthor || activeTrack?.author || '';
    const thumbnail =
      getYouTubeThumbnail(this.ytLiveVideoId) ||
      activeTrack?.thumbnailUrl ||
      getYouTubeThumbnail(activeTrack?.videoId);
    const url = this.ytLiveVideoId
      ? `https://www.youtube.com/watch?v=${this.ytLiveVideoId}`
      : activeTrack?.url;
    const isPlaying =
      this.ytPlaybackState === 'playing' || this.ytPlaybackState === 'buffering';

    return {
      bgmSource: this.settings.bgmSource,
      repeatMode: this.settings.repeatMode,
      shuffle: this.settings.shuffle,
      defaultTracks: this.defaultTracks,
      customTracks: [...this.customTracks],
      tracks: [...activeTracks],
      currentTrackIndex: activeIndex,
      playbackState: this.ytPlaybackState,
      nowPlayingTitle: title,
      nowPlayingAuthor: author,
      nowPlayingThumbnail: thumbnail,
      nowPlayingUrl: url,
      currentTime: this.ytCurrentTime,
      duration: this.ytDuration,
      errorMessage: this.ytErrorMessage,
      isPlaying,
    };
  }

  subscribePlayer(fn: (state: MusicPlayerState) => void): () => void {
    this.playerListeners.add(fn);
    return () => this.playerListeners.delete(fn);
  }

  private emitPlayer(): void {
    const snap = this.getPlayerState();
    for (const fn of this.playerListeners) fn(snap);
  }

  updateSettings(patch: Partial<SoundSettings>): void {
    const prevSource = this.settings.bgmSource;
    this.settings = {
      muted: patch.muted ?? this.settings.muted,
      bgmVolume: clamp01(patch.bgmVolume ?? this.settings.bgmVolume),
      seVolume: clamp01(patch.seVolume ?? this.settings.seVolume),
      bgmSource: patch.bgmSource ?? this.settings.bgmSource,
      repeatMode: patch.repeatMode ?? this.settings.repeatMode,
      shuffle: patch.shuffle ?? this.settings.shuffle,
    };
    saveSettings(this.settings);
    this.syncBgmVolume();

    if (patch.bgmSource && patch.bgmSource !== prevSource) {
      this.applyBgmSourceChange(patch.bgmSource);
    }

    this.emit();
  }

  setBgmSource(source: BgmSource): void {
    this.updateSettings({ bgmSource: source });
  }

  toggleRepeatMode(): void {
    this.updateSettings({
      repeatMode: this.settings.repeatMode === 'all' ? 'one' : 'all',
    });
  }

  toggleShuffle(): void {
    this.shuffleQueue = [];
    this.updateSettings({ shuffle: !this.settings.shuffle });
  }

  toggleMute(): void {
    this.updateSettings({ muted: !this.settings.muted });
  }

  private applyBgmSourceChange(nextSource: BgmSource): void {
    this.shuffleQueue = [];
    this.playHistory = [];
    this.ytErrorMessage = null;

    if (nextSource === 'off') {
      this.ytController.pause();
      this.ytPlaybackState = 'paused';
      return;
    }

    if (nextSource === 'default') {
      if (this.defaultTracks.length > 0) {
        if (this.defaultTrackIndex < 0 || this.defaultTrackIndex >= this.defaultTracks.length) {
          this.defaultTrackIndex = this.settings.shuffle
            ? Math.floor(Math.random() * this.defaultTracks.length)
            : 0;
        }
        this.loadCurrentTrack(true);
      }
      return;
    }

    // custom
    if (this.customTracks.length === 0) {
      this.ytController.pause();
      this.ytLoadedTrackId = null;
      this.ytPlaybackState = 'idle';
      this.ytLiveTitle = '';
      this.ytLiveAuthor = '';
      this.ytLiveVideoId = undefined;
      this.ytCurrentTime = 0;
      this.ytDuration = 0;
      return;
    }

    if (this.customTrackIndex < 0 || this.customTrackIndex >= this.customTracks.length) {
      this.customTrackIndex = 0;
      saveCustomPlaylist(this.customTracks, this.customTrackIndex);
    }
    this.loadCurrentTrack(true);
  }

  private syncBgmVolume(): void {
    this.ytController.setVolume(this.settings.bgmVolume, this.settings.muted);
  }

  // ==================== YouTube BGM Player ====================

  private handleYouTubeState(state: YouTubePlaybackState): void {
    this.ytPlaybackState = state;
    if (state === 'playing') {
      this.ytErrorMessage = null;
    }
    if (state === 'ended' && this.settings.bgmSource !== 'off') {
      const tracks = this.getActiveTracks();
      if (this.settings.repeatMode === 'one') {
        this.ytController.seekTo(0);
        void this.ytController.play();
      } else if (tracks.length > 1) {
        this.nextTrack();
      } else if (tracks.length === 1) {
        this.ytController.seekTo(0);
        void this.ytController.play();
      }
    }
    this.emitPlayer();
  }

  private handleYouTubeMeta(meta: {
    videoId?: string;
    title?: string;
    author?: string;
  }): void {
    let changed = false;
    if (meta.videoId && meta.videoId !== this.ytLiveVideoId) {
      this.ytLiveVideoId = meta.videoId;
      changed = true;
    }
    if (meta.title && meta.title !== this.ytLiveTitle) {
      this.ytLiveTitle = meta.title;
      changed = true;
    }
    if (meta.author && meta.author !== this.ytLiveAuthor) {
      this.ytLiveAuthor = meta.author;
      changed = true;
    }

    // カスタム曲のタイトル・チャンネル名も最新化
    if (this.settings.bgmSource === 'custom' && this.customTrackIndex >= 0) {
      const active = this.customTracks[this.customTrackIndex];
      if (active && active.kind === 'video') {
        let trackUpdated = false;
        if (meta.title && active.title !== meta.title) {
          active.title = meta.title;
          trackUpdated = true;
        }
        if (meta.author && active.author !== meta.author) {
          active.author = meta.author;
          trackUpdated = true;
        }
        if (trackUpdated) {
          saveCustomPlaylist(this.customTracks, this.customTrackIndex);
          changed = true;
        }
      }
    }

    if (changed) {
      this.emitPlayer();
    }
  }

  private loadCurrentTrack(autoplay: boolean): void {
    const tracks = this.getActiveTracks();
    const idx = this.getActiveIndex();
    const track = idx >= 0 ? tracks[idx] : undefined;
    if (!track) {
      this.ytController.stop();
      this.ytLoadedTrackId = null;
      this.ytPlaybackState = 'idle';
      this.ytLiveTitle = '';
      this.ytLiveAuthor = '';
      this.ytLiveVideoId = undefined;
      this.ytCurrentTime = 0;
      this.ytDuration = 0;
      this.emitPlayer();
      return;
    }

    this.ytLoadedTrackId = track.id;
    this.ytLiveTitle = track.title;
    this.ytLiveAuthor = track.author;
    this.ytLiveVideoId = track.videoId;
    this.ytCurrentTime = 0;
    this.ytDuration = 0;
    this.ytErrorMessage = null;
    this.emitPlayer();
    void this.ytController.loadTrack(track, autoplay);
  }

  addYouTubeUrl(
    rawUrl: string,
  ): { ok: true; track: YouTubeTrack } | { ok: false; error: string } {
    const parsed = parseYouTubeInput(rawUrl);
    if (!parsed) {
      return {
        ok: false,
        error: '有効なYouTubeの動画またはプレイリストURLを入力してください',
      };
    }

    // 既にカスタムに同じ動画/プレイリストがあればそれを再生
    const existingIdx = this.customTracks.findIndex((t) =>
      parsed.kind === 'video'
        ? t.kind === 'video' && t.videoId === parsed.videoId
        : t.kind === 'playlist' && t.playlistId === parsed.playlistId,
    );

    if (existingIdx >= 0) {
      this.playTrackInSource('custom', existingIdx);
      return { ok: true, track: this.customTracks[existingIdx]! };
    }

    const track: YouTubeTrack = {
      id: `yt_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      kind: parsed.kind,
      videoId: parsed.videoId,
      playlistId: parsed.playlistId,
      url: parsed.canonicalUrl,
      title:
        parsed.kind === 'playlist'
          ? 'YouTube プレイリスト'
          : `YouTube (${parsed.videoId})`,
      author: 'YouTube',
      thumbnailUrl: parsed.thumbnailUrl,
    };

    this.customTracks = [...this.customTracks, track];
    this.customTrackIndex = this.customTracks.length - 1;
    saveCustomPlaylist(this.customTracks, this.customTrackIndex);

    // カスタムモードに切り替えて即再生
    if (this.settings.bgmSource !== 'custom') {
      this.settings = { ...this.settings, bgmSource: 'custom' };
      saveSettings(this.settings);
      this.shuffleQueue = [];
      this.playHistory = [];
    }
    this.loadCurrentTrack(true);
    this.emit();

    // 非同期でタイトル・チャンネル名を取得
    void fetchYouTubeMeta(parsed.canonicalUrl).then((meta) => {
      if (!meta) return;
      const target = this.customTracks.find((t) => t.id === track.id);
      if (!target) return;
      if (meta.title) target.title = meta.title;
      if (meta.author) target.author = meta.author;
      if (meta.thumbnailUrl && !target.thumbnailUrl) {
        target.thumbnailUrl = meta.thumbnailUrl;
      }
      if (
        this.settings.bgmSource === 'custom' &&
        this.customTracks[this.customTrackIndex]?.id === track.id
      ) {
        if (meta.title && (!this.ytLiveTitle || this.ytLiveTitle.startsWith('YouTube'))) {
          this.ytLiveTitle = meta.title;
        }
        if (meta.author && (!this.ytLiveAuthor || this.ytLiveAuthor === 'YouTube')) {
          this.ytLiveAuthor = meta.author;
        }
      }
      saveCustomPlaylist(this.customTracks, this.customTrackIndex);
      this.emitPlayer();
    });

    return { ok: true, track };
  }

  playTrackInSource(source: 'default' | 'custom', index: number): void {
    const list = source === 'default' ? this.defaultTracks : this.customTracks;
    if (index < 0 || index >= list.length) return;

    const prevSource = this.settings.bgmSource;
    const prevIdx = this.getActiveIndex();
    if (prevSource === source && prevIdx >= 0 && prevIdx !== index) {
      this.playHistory.push(prevIdx);
      if (this.playHistory.length > 50) this.playHistory.shift();
    } else if (prevSource !== source) {
      this.shuffleQueue = [];
      this.playHistory = [];
    }

    if (source === 'default') {
      this.defaultTrackIndex = index;
    } else {
      this.customTrackIndex = index;
      saveCustomPlaylist(this.customTracks, this.customTrackIndex);
    }

    if (this.settings.bgmSource !== source) {
      this.settings = { ...this.settings, bgmSource: source };
      saveSettings(this.settings);
    }
    this.loadCurrentTrack(true);
    this.emit();
  }

  playTrackAt(index: number): void {
    if (this.settings.bgmSource === 'off') return;
    this.playTrackInSource(this.settings.bgmSource, index);
  }

  removeTrack(id: string): void {
    const idx = this.customTracks.findIndex((t) => t.id === id);
    if (idx < 0) return;

    const wasCurrent =
      this.settings.bgmSource === 'custom' && idx === this.customTrackIndex;
    const wasPlaying =
      wasCurrent &&
      (this.ytPlaybackState === 'playing' || this.ytPlaybackState === 'buffering');

    this.customTracks = this.customTracks.filter((t) => t.id !== id);
    if (this.settings.bgmSource === 'custom') {
      this.shuffleQueue = [];
      this.playHistory = [];
    }

    if (this.customTracks.length === 0) {
      this.customTrackIndex = -1;
      saveCustomPlaylist(this.customTracks, this.customTrackIndex);
      if (this.settings.bgmSource === 'custom') {
        this.loadCurrentTrack(false);
      } else {
        this.emitPlayer();
      }
      return;
    }

    if (idx < this.customTrackIndex) {
      this.customTrackIndex -= 1;
    } else if (idx === this.customTrackIndex) {
      this.customTrackIndex = Math.min(idx, this.customTracks.length - 1);
    }

    saveCustomPlaylist(this.customTracks, this.customTrackIndex);
    if (wasCurrent) {
      this.loadCurrentTrack(wasPlaying);
    } else {
      this.emitPlayer();
    }
  }

  clearTracks(): void {
    this.customTracks = [];
    this.customTrackIndex = -1;
    saveCustomPlaylist(this.customTracks, this.customTrackIndex);
    if (this.settings.bgmSource === 'custom') {
      this.shuffleQueue = [];
      this.playHistory = [];
      this.loadCurrentTrack(false);
    } else {
      this.emitPlayer();
    }
  }

  togglePlayPause(): void {
    if (this.settings.bgmSource === 'off') {
      this.setBgmSource('default');
      return;
    }

    const tracks = this.getActiveTracks();
    if (tracks.length === 0) return;

    let idx = this.getActiveIndex();
    if (idx < 0 || idx >= tracks.length) {
      idx = 0;
      this.setActiveIndex(idx);
    }
    const active = tracks[idx];
    if (!active) return;

    if (this.ytLoadedTrackId !== active.id) {
      this.loadCurrentTrack(true);
      return;
    }

    if (this.ytPlaybackState === 'playing' || this.ytPlaybackState === 'buffering') {
      this.ytController.pause();
    } else {
      void this.ytController.play();
    }
  }

  nextTrack(): void {
    if (this.settings.bgmSource === 'off') return;
    const tracks = this.getActiveTracks();
    if (tracks.length === 0) return;

    const currentIdx = this.getActiveIndex();
    const active = currentIdx >= 0 ? tracks[currentIdx] : undefined;
    if (active?.kind === 'playlist' && tracks.length === 1) {
      this.ytController.nextVideo();
      return;
    }

    let nextIdx: number;
    if (this.settings.shuffle && tracks.length > 1) {
      this.shuffleQueue = this.shuffleQueue.filter(
        (i) => i >= 0 && i < tracks.length && i !== currentIdx,
      );
      if (this.shuffleQueue.length === 0) {
        this.shuffleQueue = buildShuffledIndices(tracks.length, currentIdx);
      }
      nextIdx = this.shuffleQueue.shift() ?? 0;
    } else {
      nextIdx = (currentIdx + 1) % tracks.length;
    }

    this.playTrackInSource(this.settings.bgmSource, nextIdx);
  }

  prevTrack(): void {
    if (this.settings.bgmSource === 'off') return;
    const tracks = this.getActiveTracks();
    if (tracks.length === 0) return;

    if (this.ytCurrentTime > 3) {
      this.seekTo(0);
      return;
    }

    const currentIdx = this.getActiveIndex();
    const active = currentIdx >= 0 ? tracks[currentIdx] : undefined;
    if (active?.kind === 'playlist' && tracks.length === 1) {
      this.ytController.previousVideo();
      return;
    }

    // 履歴があれば直前の曲へ戻る
    while (this.playHistory.length > 0) {
      const prevIdx = this.playHistory.pop()!;
      if (prevIdx >= 0 && prevIdx < tracks.length && prevIdx !== currentIdx) {
        this.setActiveIndex(prevIdx);
        this.loadCurrentTrack(true);
        return;
      }
    }

    const prevIdx = (currentIdx - 1 + tracks.length) % tracks.length;
    this.setActiveIndex(prevIdx);
    this.loadCurrentTrack(true);
  }

  seekTo(seconds: number): void {
    if (this.settings.bgmSource === 'off') return;
    this.ytCurrentTime = Math.max(0, seconds);
    this.ytController.seekTo(this.ytCurrentTime);
    this.emitPlayer();
  }

  // ==================== SE ====================

  playSe(id: SeId): void {
    if (this.settings.muted || this.settings.seVolume <= 0.001) return;
    const ctx = this.ensureContext();
    if (!ctx) return;
    playProceduralSe(ctx, id, this.settings.seVolume);
  }
}

export const soundManager = new SoundManager();

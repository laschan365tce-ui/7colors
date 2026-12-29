export interface YouTubeTrack {
  id: string;
  kind: 'video' | 'playlist';
  videoId?: string;
  playlistId?: string;
  url: string;
  title: string;
  author: string;
  thumbnailUrl?: string;
}

export type YouTubePlaybackState =
  | 'idle'
  | 'loading'
  | 'playing'
  | 'paused'
  | 'buffering'
  | 'ended'
  | 'error';

export interface ParsedYouTubeInput {
  kind: 'video' | 'playlist';
  videoId?: string;
  playlistId?: string;
  canonicalUrl: string;
  thumbnailUrl?: string;
}

const VIDEO_ID_RE = /^[a-zA-Z0-9_-]{11}$/;
const PLAYLIST_ID_RE = /^[a-zA-Z0-9_-]{10,}$/;

export function getYouTubeThumbnail(videoId?: string): string | undefined {
  if (!videoId || !VIDEO_ID_RE.test(videoId)) return undefined;
  return `https://i.ytimg.com/vi/${videoId}/mqdefault.jpg`;
}

export function parseYouTubeInput(raw: string): ParsedYouTubeInput | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // 生の11文字動画ID
  if (VIDEO_ID_RE.test(trimmed)) {
    return {
      kind: 'video',
      videoId: trimmed,
      canonicalUrl: `https://www.youtube.com/watch?v=${trimmed}`,
      thumbnailUrl: getYouTubeThumbnail(trimmed),
    };
  }

  let parsed: URL;
  try {
    const withProtocol = /^https?:\/\//i.test(trimmed)
      ? trimmed
      : `https://${trimmed}`;
    parsed = new URL(withProtocol);
  } catch {
    return null;
  }

  const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
  const isYouTubeHost =
    host === 'youtu.be' ||
    host === 'youtube.com' ||
    host === 'm.youtube.com' ||
    host === 'music.youtube.com' ||
    host === 'youtube-nocookie.com';

  if (!isYouTubeHost) return null;

  const listParam = parsed.searchParams.get('list')?.trim() ?? '';
  const pathParts = parsed.pathname.split('/').filter(Boolean);

  // /playlist?list=...
  if (pathParts[0] === 'playlist' && PLAYLIST_ID_RE.test(listParam)) {
    return {
      kind: 'playlist',
      playlistId: listParam,
      canonicalUrl: `https://www.youtube.com/playlist?list=${listParam}`,
    };
  }

  let videoId = '';
  if (host === 'youtu.be') {
    videoId = pathParts[0] ?? '';
  } else if (pathParts[0] === 'watch') {
    videoId = parsed.searchParams.get('v')?.trim() ?? '';
  } else if (
    pathParts[0] === 'shorts' ||
    pathParts[0] === 'live' ||
    pathParts[0] === 'embed' ||
    pathParts[0] === 'v'
  ) {
    videoId = pathParts[1] ?? '';
  }

  if (VIDEO_ID_RE.test(videoId)) {
    return {
      kind: 'video',
      videoId,
      canonicalUrl: `https://www.youtube.com/watch?v=${videoId}`,
      thumbnailUrl: getYouTubeThumbnail(videoId),
    };
  }

  // 動画IDがなくlistパラメータのみある場合
  if (PLAYLIST_ID_RE.test(listParam)) {
    return {
      kind: 'playlist',
      playlistId: listParam,
      canonicalUrl: `https://www.youtube.com/playlist?list=${listParam}`,
    };
  }

  return null;
}

export async function fetchYouTubeMeta(
  url: string,
): Promise<{ title?: string; author?: string; thumbnailUrl?: string } | null> {
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 5000);
    const res = await fetch(
      `https://noembed.com/embed?url=${encodeURIComponent(url)}`,
      { signal: controller.signal },
    );
    window.clearTimeout(timer);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      title?: string;
      author_name?: string;
      thumbnail_url?: string;
      error?: string;
    };
    if (data.error) return null;
    return {
      title: data.title?.trim() || undefined,
      author: data.author_name?.trim() || undefined,
      thumbnailUrl: data.thumbnail_url?.trim() || undefined,
    };
  } catch {
    return null;
  }
}

// ==================== YouTube IFrame API Minimal Types ====================

interface YtVideoData {
  video_id?: string;
  title?: string;
  author?: string;
}

interface YtPlayerInstance {
  loadVideoById(videoId: string): void;
  cueVideoById(videoId: string): void;
  loadPlaylist(options: { list: string; listType: 'playlist'; index?: number }): void;
  cuePlaylist(options: { list: string; listType: 'playlist'; index?: number }): void;
  playVideo(): void;
  pauseVideo(): void;
  stopVideo(): void;
  nextVideo(): void;
  previousVideo(): void;
  seekTo(seconds: number, allowSeekAhead?: boolean): void;
  setVolume(volume: number): void;
  mute(): void;
  unMute(): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  getVideoData(): YtVideoData | undefined;
  destroy(): void;
}

interface YtNamespace {
  Player: new (
    element: HTMLElement | string,
    options: {
      width?: number | string;
      height?: number | string;
      playerVars?: Record<string, number | string>;
      events?: {
        onReady?: () => void;
        onStateChange?: (e: { data: number }) => void;
        onError?: (e: { data: number }) => void;
      };
    },
  ) => YtPlayerInstance;
  PlayerState: {
    UNSTARTED: -1;
    ENDED: 0;
    PLAYING: 1;
    PAUSED: 2;
    BUFFERING: 3;
    CUED: 5;
  };
}

declare global {
  interface Window {
    YT?: YtNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiLoadPromise: Promise<YtNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YtNamespace> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Window is not available'));
  }
  if (window.YT && typeof window.YT.Player === 'function') {
    return Promise.resolve(window.YT);
  }
  if (apiLoadPromise) return apiLoadPromise;

  apiLoadPromise = new Promise<YtNamespace>((resolve, reject) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    const timeout = window.setTimeout(() => {
      apiLoadPromise = null;
      reject(new Error('YouTube Player API の読み込みがタイムアウトしました'));
    }, 15000);

    window.onYouTubeIframeAPIReady = () => {
      window.clearTimeout(timeout);
      if (typeof prevReady === 'function') {
        try {
          prevReady();
        } catch {
          // ignore
        }
      }
      if (window.YT && typeof window.YT.Player === 'function') {
        resolve(window.YT);
      } else {
        apiLoadPromise = null;
        reject(new Error('YouTube Player API の初期化に失敗しました'));
      }
    };

    const existing = document.querySelector<HTMLScriptElement>(
      'script[src="https://www.youtube.com/iframe_api"]',
    );
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => {
        window.clearTimeout(timeout);
        apiLoadPromise = null;
        reject(new Error('YouTube Player API に接続できませんでした'));
      };
      document.head.appendChild(script);
    }
  });

  return apiLoadPromise;
}

function mapYtError(code: number): string {
  switch (code) {
    case 2:
      return '無効なYouTubeリンクです';
    case 5:
      return '音声プレイヤーで再生できませんでした';
    case 100:
      return '動画が見つからないか非公開です';
    case 101:
    case 150:
    case 153:
      return 'この動画は埋め込み再生が制限されています';
    default:
      return `再生エラーが発生しました (code: ${code})`;
  }
}

export interface YouTubeControllerCallbacks {
  onStateChange: (state: YouTubePlaybackState) => void;
  onMetaUpdate: (meta: { videoId?: string; title?: string; author?: string }) => void;
  onProgress: (currentTime: number, duration: number) => void;
  onError: (message: string, code: number) => void;
}

export class YouTubeAudioController {
  private callbacks: YouTubeControllerCallbacks;
  private player: YtPlayerInstance | null = null;
  private initPromise: Promise<YtPlayerInstance> | null = null;
  private progressTimer: number | null = null;
  private volume01 = 0.35;
  private muted = false;

  constructor(callbacks: YouTubeControllerCallbacks) {
    this.callbacks = callbacks;
  }

  private ensureHostElement(): HTMLElement {
    let host = document.getElementById('yt-bgm-hidden-host');
    if (!host) {
      host = document.createElement('div');
      host.id = 'yt-bgm-hidden-host';
      host.setAttribute('aria-hidden', 'true');
      Object.assign(host.style, {
        position: 'fixed',
        left: '-9999px',
        top: '-9999px',
        width: '200px',
        height: '200px',
        opacity: '0.01',
        pointerEvents: 'none',
        overflow: 'hidden',
        zIndex: '-1',
      });
      const mount = document.createElement('div');
      mount.id = 'yt-bgm-player-mount';
      host.appendChild(mount);
      document.body.appendChild(host);
    }
    let mount = document.getElementById('yt-bgm-player-mount');
    if (!mount) {
      mount = document.createElement('div');
      mount.id = 'yt-bgm-player-mount';
      host.appendChild(mount);
    }
    return mount;
  }

  private async ensurePlayer(): Promise<YtPlayerInstance> {
    if (this.player) return this.player;
    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const YT = await loadYouTubeIframeApi();
      const mountEl = this.ensureHostElement();
      const origin =
        typeof window !== 'undefined' && window.location.origin.startsWith('http')
          ? window.location.origin
          : undefined;

      return await new Promise<YtPlayerInstance>((resolve, reject) => {
        const timeout = window.setTimeout(() => {
          this.initPromise = null;
          reject(new Error('YouTubeプレイヤーの準備がタイムアウトしました'));
        }, 15000);

        let instance: YtPlayerInstance;
        instance = new YT.Player(mountEl, {
          width: 200,
          height: 200,
          playerVars: {
            autoplay: 0,
            controls: 0,
            disablekb: 1,
            fs: 0,
            iv_load_policy: 3,
            modestbranding: 1,
            playsinline: 1,
            rel: 0,
            ...(origin ? { origin } : {}),
          },
          events: {
            onReady: () => {
              window.clearTimeout(timeout);
              this.player = instance;
              this.applyVolume();
              resolve(instance);
            },
            onStateChange: (e) => {
              this.handleYtState(e.data);
            },
            onError: (e) => {
              this.stopProgressPolling();
              this.callbacks.onStateChange('error');
              this.callbacks.onError(mapYtError(e.data), e.data);
            },
          },
        });
      });
    })();

    try {
      return await this.initPromise;
    } catch (err) {
      this.initPromise = null;
      throw err;
    }
  }

  private handleYtState(code: number): void {
    this.syncVideoData();
    switch (code) {
      case 1: // PLAYING
        this.applyVolume();
        this.startProgressPolling();
        this.callbacks.onStateChange('playing');
        break;
      case 2: // PAUSED
        this.stopProgressPolling();
        this.callbacks.onStateChange('paused');
        break;
      case 3: // BUFFERING
        this.callbacks.onStateChange('buffering');
        break;
      case 0: // ENDED
        this.stopProgressPolling();
        this.callbacks.onStateChange('ended');
        break;
      case 5: // CUED
        this.stopProgressPolling();
        this.callbacks.onStateChange('paused');
        break;
      default:
        break;
    }
  }

  private syncVideoData(): void {
    if (!this.player) return;
    try {
      const data = this.player.getVideoData();
      if (data && (data.title || data.video_id || data.author)) {
        this.callbacks.onMetaUpdate({
          videoId: data.video_id || undefined,
          title: data.title?.trim() || undefined,
          author: data.author?.trim() || undefined,
        });
      }
      const cur = Number(this.player.getCurrentTime()) || 0;
      const dur = Number(this.player.getDuration()) || 0;
      if (dur > 0) {
        this.callbacks.onProgress(cur, dur);
      }
    } catch {
      // ignore transient API read errors
    }
  }

  private startProgressPolling(): void {
    this.stopProgressPolling();
    this.progressTimer = window.setInterval(() => {
      if (!this.player) return;
      try {
        const cur = Number(this.player.getCurrentTime()) || 0;
        const dur = Number(this.player.getDuration()) || 0;
        this.callbacks.onProgress(cur, dur);
        // プレイリスト再生中に曲が変わった場合もタイトルを拾う
        const data = this.player.getVideoData();
        if (data && (data.title || data.video_id)) {
          this.callbacks.onMetaUpdate({
            videoId: data.video_id || undefined,
            title: data.title?.trim() || undefined,
            author: data.author?.trim() || undefined,
          });
        }
      } catch {
        // ignore
      }
    }, 500);
  }

  private stopProgressPolling(): void {
    if (this.progressTimer !== null) {
      window.clearInterval(this.progressTimer);
      this.progressTimer = null;
    }
  }

  private applyVolume(): void {
    if (!this.player) return;
    try {
      const vol = Math.round(Math.max(0, Math.min(1, this.volume01)) * 100);
      this.player.setVolume(vol);
      if (this.muted || vol === 0) {
        this.player.mute();
      } else {
        this.player.unMute();
      }
    } catch {
      // ignore
    }
  }

  setVolume(volume01: number, muted: boolean): void {
    this.volume01 = volume01;
    this.muted = muted;
    this.applyVolume();
  }

  async loadTrack(track: YouTubeTrack, autoplay: boolean): Promise<void> {
    this.callbacks.onStateChange('loading');
    this.callbacks.onProgress(0, 0);
    try {
      const player = await this.ensurePlayer();
      this.applyVolume();
      if (track.kind === 'playlist' && track.playlistId) {
        if (autoplay) {
          player.loadPlaylist({ list: track.playlistId, listType: 'playlist', index: 0 });
        } else {
          player.cuePlaylist({ list: track.playlistId, listType: 'playlist', index: 0 });
        }
      } else if (track.videoId) {
        if (autoplay) {
          player.loadVideoById(track.videoId);
        } else {
          player.cueVideoById(track.videoId);
        }
      }
    } catch (err) {
      this.callbacks.onStateChange('error');
      this.callbacks.onError(
        err instanceof Error ? err.message : 'YouTubeの読み込みに失敗しました',
        -1,
      );
    }
  }

  async play(): Promise<void> {
    try {
      const player = await this.ensurePlayer();
      this.applyVolume();
      player.playVideo();
    } catch (err) {
      this.callbacks.onStateChange('error');
      this.callbacks.onError(
        err instanceof Error ? err.message : '再生に失敗しました',
        -1,
      );
    }
  }

  pause(): void {
    this.stopProgressPolling();
    try {
      this.player?.pauseVideo();
    } catch {
      // ignore
    }
  }

  stop(): void {
    this.stopProgressPolling();
    try {
      this.player?.stopVideo();
    } catch {
      // ignore
    }
  }

  nextVideo(): void {
    try {
      this.player?.nextVideo();
    } catch {
      // ignore
    }
  }

  previousVideo(): void {
    try {
      this.player?.previousVideo();
    } catch {
      // ignore
    }
  }

  seekTo(seconds: number): void {
    try {
      this.player?.seekTo(Math.max(0, seconds), true);
    } catch {
      // ignore
    }
  }
}

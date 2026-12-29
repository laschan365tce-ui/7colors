import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  IconClose,
  IconExternalLink,
  IconMusic,
  IconPause,
  IconPlay,
  IconPlus,
  IconRepeat,
  IconShuffle,
  IconSkipBack,
  IconSkipForward,
  IconTrash,
  IconVolumeOff,
  IconVolumeOn,
} from './Icons.tsx';
import {
  soundManager,
  type BgmSource,
  type MusicPlayerState,
  type SoundSettings,
} from './soundManager.ts';

function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

export interface SoundControlProps {
  inline?: boolean;
}

export function SoundControl({ inline = false }: SoundControlProps) {
  const [settings, setSettings] = useState<SoundSettings>(() =>
    soundManager.getSettings(),
  );
  const [player, setPlayer] = useState<MusicPlayerState>(() =>
    soundManager.getPlayerState(),
  );
  const [open, setOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [seekingTime, setSeekingTime] = useState<number | null>(null);
  const [isMobile, setIsMobile] = useState<boolean>(() =>
    typeof window !== 'undefined'
      ? window.matchMedia('(max-width: 768px)').matches
      : false,
  );
  const rootRef = useRef<HTMLDivElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 768px)');
    const onChange = (e: MediaQueryListEvent) => setIsMobile(e.matches);
    setIsMobile(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    const unsubSettings = soundManager.subscribe(setSettings);
    const unsubPlayer = soundManager.subscribePlayer(setPlayer);
    return () => {
      unsubSettings();
      unsubPlayer();
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (rootRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      setOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  const isMuted =
    settings.muted || (settings.bgmVolume === 0 && settings.seVolume === 0);
  const isActiveAudio = player.bgmSource !== 'off';
  const activeTrack =
    player.currentTrackIndex >= 0
      ? player.tracks[player.currentTrackIndex]
      : undefined;
  const canSkip =
    isActiveAudio &&
    (player.tracks.length > 1 || activeTrack?.kind === 'playlist');
  const displayTime = seekingTime !== null ? seekingTime : player.currentTime;
  const shouldMarquee = player.nowPlayingTitle.length > 18;

  const handleAddUrl = (e: FormEvent) => {
    e.preventDefault();
    const res = soundManager.addYouTubeUrl(urlInput);
    if (!res.ok) {
      setInputError(res.error);
      soundManager.playSe('error');
      return;
    }
    setUrlInput('');
    setInputError(null);
    soundManager.playSe('click');
  };

  const handleSourceChange = (src: BgmSource) => {
    soundManager.playSe('click');
    soundManager.setBgmSource(src);
  };

  const miniSubText = (() => {
    if (player.errorMessage) return '再生エラー（クリックで確認）';
    if (player.bgmSource === 'off') return 'クリックして設定';
    if (player.tracks.length === 0) return 'YouTube URLを追加';
    if (player.playbackState === 'loading' || player.playbackState === 'buffering') {
      return '読み込み中...';
    }
    if (!player.isPlaying) return '一時停止中';
    return player.nowPlayingAuthor || 'YouTube Audio';
  })();

  return (
    <div className={`sound-control-dock ${inline ? 'is-inline' : ''}`} ref={rootRef}>
      {/* 常時表示ミニ音楽プレイヤーバー */}
      <div className={`music-mini-bar ${player.isPlaying ? 'is-playing' : ''}`}>
        <button
          type="button"
          className="music-mini-info"
          onClick={() => {
            setOpen((v) => !v);
            soundManager.playSe('click');
          }}
          title={`${player.nowPlayingTitle}${player.nowPlayingAuthor ? ` - ${player.nowPlayingAuthor}` : ''} (クリックでプレイヤーを開く)`}
        >
          <span className="music-mini-art">
            {isActiveAudio && player.nowPlayingThumbnail ? (
              <img src={player.nowPlayingThumbnail} alt="" />
            ) : (
              <IconMusic size={14} />
            )}
            {player.isPlaying && !isMuted && (
              <span className="music-eq-bars" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
            )}
          </span>

          <span className="music-mini-meta">
            <span className="music-mini-title-wrap">
              <span className={`music-mini-title ${shouldMarquee ? 'is-marquee' : ''}`}>
                {player.nowPlayingTitle}
              </span>
            </span>
            <span className={`music-mini-sub ${player.errorMessage ? 'is-error' : ''}`}>
              {miniSubText}
            </span>
          </span>
        </button>

        <div className="music-mini-actions">
          {(player.bgmSource === 'off' || player.tracks.length > 0) && (
            <button
              type="button"
              className="music-mini-icon-btn"
              onClick={() => {
                soundManager.playSe('click');
                soundManager.togglePlayPause();
              }}
              title={player.isPlaying ? '一時停止' : '再生'}
              aria-label={player.isPlaying ? '一時停止' : '再生'}
            >
              {player.isPlaying ? <IconPause size={13} /> : <IconPlay size={13} />}
            </button>
          )}

          {canSkip && (
            <button
              type="button"
              className="music-mini-icon-btn"
              onClick={() => {
                soundManager.playSe('click');
                soundManager.nextTrack();
              }}
              title="次の曲"
              aria-label="次の曲"
            >
              <IconSkipForward size={13} />
            </button>
          )}

          <button
            type="button"
            className={`music-mini-icon-btn music-mini-vol-btn ${open ? 'is-active' : ''}`}
            onClick={() => {
              setOpen((v) => !v);
              soundManager.playSe('click');
            }}
            title="BGMプレイヤー・音量設定"
            aria-label="BGMプレイヤー・音量設定"
          >
            {isMuted ? <IconVolumeOff size={15} /> : <IconVolumeOn size={15} />}
          </button>
        </div>
      </div>

      {/* 展開音楽プレイヤー＆サウンド設定パネル */}
      {open && (() => {
        const panel = (
          <div
            ref={popoverRef}
            className={`sound-popover music-player-popover ${isMobile ? 'is-mobile-portal' : ''}`}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="music-rainbow-accent" />

            <div className="sound-popover-header">
              <strong className="music-panel-heading">
                <IconMusic size={15} /> BGM プレイヤー
              </strong>
              <div className="music-header-actions">
                <button
                  type="button"
                  className="sound-mute-chip"
                  onClick={() => soundManager.toggleMute()}
                >
                  {settings.muted ? (
                    <>
                      <IconVolumeOff size={13} /> ミュート中
                    </>
                  ) : (
                    <>
                      <IconVolumeOn size={13} /> オン
                    </>
                  )}
                </button>
                {isMobile && (
                  <button
                    type="button"
                    className="music-popover-close"
                    onClick={() => setOpen(false)}
                    aria-label="閉じる"
                  >
                    <IconClose size={15} />
                  </button>
                )}
              </div>
            </div>

          {/* BGMモード切替（デフォルト / カスタム / オフ） */}
          <div className="music-source-tabs" role="tablist" aria-label="BGMモード">
            <button
              type="button"
              role="tab"
              aria-selected={player.bgmSource === 'default'}
              className={`music-source-tab ${player.bgmSource === 'default' ? 'is-active' : ''}`}
              onClick={() => handleSourceChange('default')}
            >
              デフォルト
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={player.bgmSource === 'custom'}
              className={`music-source-tab ${player.bgmSource === 'custom' ? 'is-active' : ''}`}
              onClick={() => handleSourceChange('custom')}
            >
              カスタム{player.customTracks.length > 0 ? ` (${player.customTracks.length})` : ''}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={player.bgmSource === 'off'}
              className={`music-source-tab ${player.bgmSource === 'off' ? 'is-active' : ''}`}
              onClick={() => handleSourceChange('off')}
            >
              オフ
            </button>
          </div>

          {/* Now Playing カード */}
          {isActiveAudio && player.tracks.length > 0 && (
            <div className="music-now-playing">
              <div className="music-np-top">
                <div className="music-np-thumb">
                  {player.nowPlayingThumbnail ? (
                    <img src={player.nowPlayingThumbnail} alt="" />
                  ) : (
                    <IconMusic size={22} />
                  )}
                </div>
                <div className="music-np-info">
                  <div className="music-np-title" title={player.nowPlayingTitle}>
                    {player.nowPlayingTitle}
                  </div>
                  <div className="music-np-author">
                    {player.nowPlayingAuthor || 'YouTube'}
                  </div>
                </div>
                {player.nowPlayingUrl && (
                  <a
                    href={player.nowPlayingUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="music-np-ext"
                    title="YouTubeで開く"
                    aria-label="YouTubeで開く"
                  >
                    <IconExternalLink size={14} />
                  </a>
                )}
              </div>

              {player.errorMessage && (
                <div className="music-error-banner">{player.errorMessage}</div>
              )}

              {/* シークバー */}
              <div className="music-seek-row">
                <span className="music-time">{formatTime(displayTime)}</span>
                <input
                  type="range"
                  className="music-seek-slider"
                  min={0}
                  max={Math.max(1, Math.floor(player.duration))}
                  value={Math.min(
                    Math.max(0, Math.floor(displayTime)),
                    Math.max(1, Math.floor(player.duration)),
                  )}
                  disabled={player.duration <= 0}
                  onChange={(e) => setSeekingTime(Number(e.target.value))}
                  onPointerUp={() => {
                    if (seekingTime !== null) {
                      soundManager.seekTo(seekingTime);
                      setSeekingTime(null);
                    }
                  }}
                  onKeyUp={() => {
                    if (seekingTime !== null) {
                      soundManager.seekTo(seekingTime);
                      setSeekingTime(null);
                    }
                  }}
                  aria-label="再生位置"
                />
                <span className="music-time">{formatTime(player.duration)}</span>
              </div>

              {/* トランスポートボタン */}
              <div className="music-transport">
                <button
                  type="button"
                  className={`music-ctrl-btn ${player.shuffle ? 'is-toggled' : ''}`}
                  onClick={() => {
                    soundManager.playSe('click');
                    soundManager.toggleShuffle();
                  }}
                  title={
                    player.shuffle
                      ? 'ランダム再生オン（クリックで順番再生）'
                      : '順番再生（クリックでランダム再生）'
                  }
                  aria-label="ランダム再生切替"
                >
                  <IconShuffle size={14} />
                </button>

                <button
                  type="button"
                  className="music-ctrl-btn"
                  onClick={() => {
                    soundManager.playSe('click');
                    soundManager.prevTrack();
                  }}
                  title="前の曲 / 頭出し"
                  aria-label="前の曲"
                >
                  <IconSkipBack size={16} />
                </button>

                <button
                  type="button"
                  className="music-ctrl-btn music-ctrl-play"
                  onClick={() => {
                    soundManager.playSe('click');
                    soundManager.togglePlayPause();
                  }}
                  title={player.isPlaying ? '一時停止' : '再生'}
                  aria-label={player.isPlaying ? '一時停止' : '再生'}
                >
                  {player.isPlaying ? <IconPause size={17} /> : <IconPlay size={17} />}
                </button>

                <button
                  type="button"
                  className="music-ctrl-btn"
                  onClick={() => {
                    soundManager.playSe('click');
                    soundManager.nextTrack();
                  }}
                  disabled={!canSkip}
                  title="次の曲"
                  aria-label="次の曲"
                >
                  <IconSkipForward size={16} />
                </button>

                <button
                  type="button"
                  className={`music-ctrl-btn ${player.repeatMode === 'one' ? 'is-toggled' : ''}`}
                  onClick={() => {
                    soundManager.playSe('click');
                    soundManager.toggleRepeatMode();
                  }}
                  title={
                    player.repeatMode === 'one'
                      ? '1曲リピート中（クリックで全曲ループ）'
                      : '全曲ループ中（クリックで1曲リピート）'
                  }
                  aria-label="リピート切替"
                >
                  <IconRepeat size={14} />
                  {player.repeatMode === 'one' && (
                    <span className="music-repeat-badge">1</span>
                  )}
                </button>
              </div>
            </div>
          )}

          {/* カスタムタブ：URL追加フォーム＋カスタム一覧 */}
          {player.bgmSource === 'custom' && (
            <>
              <form className="music-add-form" onSubmit={handleAddUrl}>
                <input
                  type="text"
                  className="music-url-input"
                  placeholder="YouTubeの動画・プレイリストURLを貼る"
                  value={urlInput}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    if (inputError) setInputError(null);
                  }}
                />
                <button type="submit" className="music-add-btn" title="曲を追加して再生">
                  <IconPlus size={14} /> 追加
                </button>
              </form>
              {inputError && <div className="music-input-error">{inputError}</div>}

              <div className="music-playlist-section">
                <div className="music-playlist-header">
                  <span>カスタム曲 ({player.customTracks.length})</span>
                  {player.customTracks.length > 0 && (
                    <button
                      type="button"
                      className="music-clear-btn"
                      onClick={() => {
                        soundManager.playSe('click');
                        soundManager.clearTracks();
                      }}
                    >
                      すべて削除
                    </button>
                  )}
                </div>

                {player.customTracks.length === 0 ? (
                  <p className="music-empty-hint">
                    好きなYouTube動画やプレイリストのURLを追加すると、自分だけのBGMリストで再生できます
                  </p>
                ) : (
                  <ul className="music-track-list">
                    {player.customTracks.map((track, idx) => {
                      const isCurrent = idx === player.currentTrackIndex;
                      return (
                        <li
                          key={track.id}
                          className={`music-track-item ${isCurrent ? 'is-current' : ''}`}
                        >
                          <button
                            type="button"
                            className="music-track-select"
                            onClick={() => {
                              soundManager.playSe('click');
                              soundManager.playTrackInSource('custom', idx);
                            }}
                            title={track.title}
                          >
                            <span className="music-track-thumb">
                              {track.thumbnailUrl ? (
                                <img src={track.thumbnailUrl} alt="" />
                              ) : (
                                <IconMusic size={12} />
                              )}
                            </span>
                            <span className="music-track-text">
                              <span className="music-track-title">{track.title}</span>
                              <span className="music-track-author">
                                {track.kind === 'playlist' ? 'プレイリスト' : track.author}
                              </span>
                            </span>
                          </button>
                          <button
                            type="button"
                            className="music-track-del"
                            onClick={() => {
                              soundManager.playSe('click');
                              soundManager.removeTrack(track.id);
                            }}
                            title="削除"
                            aria-label={`${track.title} を削除`}
                          >
                            <IconTrash size={13} />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            </>
          )}

          {/* デフォルトタブ：プリセット25曲一覧 */}
          {player.bgmSource === 'default' && (
            <div className="music-playlist-section">
              <div className="music-playlist-header">
                <span>デフォルト BGM ({player.defaultTracks.length}曲)</span>
                <span className="music-mode-pill">
                  {player.shuffle ? 'ランダム再生' : '順番再生'}
                </span>
              </div>

              <ul className="music-track-list">
                {player.defaultTracks.map((track, idx) => {
                  const isCurrent = idx === player.currentTrackIndex;
                  return (
                    <li
                      key={track.id}
                      className={`music-track-item ${isCurrent ? 'is-current' : ''}`}
                    >
                      <button
                        type="button"
                        className="music-track-select"
                        onClick={() => {
                          soundManager.playSe('click');
                          soundManager.playTrackInSource('default', idx);
                        }}
                        title={track.title}
                      >
                        <span className="music-track-thumb">
                          {track.thumbnailUrl ? (
                            <img src={track.thumbnailUrl} alt="" />
                          ) : (
                            <IconMusic size={12} />
                          )}
                        </span>
                        <span className="music-track-text">
                          <span className="music-track-title">{track.title}</span>
                          <span className="music-track-author">{track.author}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* 音量スライダー & SEテスト */}
          <div className="music-volume-section">
            <label className="sound-slider-row">
              <span>BGM</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(settings.bgmVolume * 100)}
                onChange={(e) =>
                  soundManager.updateSettings({
                    bgmVolume: Number(e.target.value) / 100,
                  })
                }
              />
              <span className="sound-pct">
                {Math.round(settings.bgmVolume * 100)}%
              </span>
            </label>

            <label className="sound-slider-row">
              <span>SE</span>
              <input
                type="range"
                min={0}
                max={100}
                value={Math.round(settings.seVolume * 100)}
                onChange={(e) =>
                  soundManager.updateSettings({
                    seVolume: Number(e.target.value) / 100,
                  })
                }
              />
              <span className="sound-pct">
                {Math.round(settings.seVolume * 100)}%
              </span>
            </label>

            <div className="sound-test-row">
              <button
                type="button"
                className="sound-test-btn"
                onClick={() => soundManager.playSe('draw')}
              >
                ドロー
              </button>
              <button
                type="button"
                className="sound-test-btn"
                onClick={() => soundManager.playSe('play')}
              >
                登場
              </button>
              <button
                type="button"
                className="sound-test-btn"
                onClick={() => soundManager.playSe('attack')}
              >
                アタック
              </button>
              <button
                type="button"
                className="sound-test-btn"
                onClick={() => soundManager.playSe('ko')}
              >
                撃破
              </button>
              <button
                type="button"
                className="sound-test-btn"
                onClick={() => soundManager.playSe('block')}
              >
                ブロック
              </button>
              <button
                type="button"
                className="sound-test-btn"
                onClick={() => soundManager.playSe('trigger')}
              >
                トリガー
              </button>
              <button
                type="button"
                className="sound-test-btn"
                onClick={() => soundManager.playSe('colorCall')}
              >
                コール成功
              </button>
              <button
                type="button"
                className="sound-test-btn"
                onClick={() => soundManager.playSe('callMiss')}
              >
                コール失敗
              </button>
              <button
                type="button"
                className="sound-test-btn"
                onClick={() => soundManager.playSe('spCall')}
              >
                SPコール
              </button>
              <button
                type="button"
                className="sound-test-btn"
                onClick={() => soundManager.playSe('turnStart')}
              >
                ターン開始
              </button>
              <button
                type="button"
                className="sound-test-btn"
                onClick={() => soundManager.playSe('victory')}
              >
                勝利
              </button>
              <button
                type="button"
                className="sound-test-btn"
                onClick={() => soundManager.playSe('defeat')}
              >
                敗北
              </button>
            </div>
          </div>
        </div>
        );
        return isMobile
          ? createPortal(
              <div
                className="music-popover-backdrop"
                onClick={() => setOpen(false)}
              >
                {panel}
              </div>,
              document.body,
            )
          : panel;
      })()}
    </div>
  );
}

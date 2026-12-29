import { describe, expect, it } from 'vitest';
import { parseYouTubeInput } from './youtubePlayer.ts';

describe('parseYouTubeInput', () => {
  it('parses standard watch URL', () => {
    const res = parseYouTubeInput('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(res).toEqual({
      kind: 'video',
      videoId: 'dQw4w9WgXcQ',
      canonicalUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      thumbnailUrl: 'https://i.ytimg.com/vi/dQw4w9WgXcQ/mqdefault.jpg',
    });
  });

  it('parses youtu.be short URL with timestamp', () => {
    const res = parseYouTubeInput('https://youtu.be/dQw4w9WgXcQ?t=42');
    expect(res?.kind).toBe('video');
    expect(res?.videoId).toBe('dQw4w9WgXcQ');
  });

  it('parses YouTube Music, shorts, live, and embed URLs', () => {
    expect(
      parseYouTubeInput('https://music.youtube.com/watch?v=dQw4w9WgXcQ')?.videoId,
    ).toBe('dQw4w9WgXcQ');
    expect(
      parseYouTubeInput('https://www.youtube.com/shorts/dQw4w9WgXcQ')?.videoId,
    ).toBe('dQw4w9WgXcQ');
    expect(
      parseYouTubeInput('https://www.youtube.com/live/dQw4w9WgXcQ')?.videoId,
    ).toBe('dQw4w9WgXcQ');
    expect(
      parseYouTubeInput('https://www.youtube.com/embed/dQw4w9WgXcQ')?.videoId,
    ).toBe('dQw4w9WgXcQ');
  });

  it('parses playlist URL', () => {
    const res = parseYouTubeInput(
      'https://www.youtube.com/playlist?list=PL1234567890abcdef',
    );
    expect(res).toEqual({
      kind: 'playlist',
      playlistId: 'PL1234567890abcdef',
      canonicalUrl: 'https://www.youtube.com/playlist?list=PL1234567890abcdef',
    });
  });

  it('parses raw 11-char video ID', () => {
    const res = parseYouTubeInput('dQw4w9WgXcQ');
    expect(res?.kind).toBe('video');
    expect(res?.videoId).toBe('dQw4w9WgXcQ');
  });

  it('rejects non-YouTube URLs and empty input', () => {
    expect(parseYouTubeInput('')).toBeNull();
    expect(parseYouTubeInput('https://example.com/watch?v=dQw4w9WgXcQ')).toBeNull();
    expect(parseYouTubeInput('not-a-valid-url')).toBeNull();
  });
});

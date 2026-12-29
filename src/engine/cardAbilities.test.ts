import { describe, expect, it } from 'vitest';
import {
  deriveSetCode,
  parseCardAbilitiesFromText,
  parseDeckRules,
} from './cardAbilities.ts';

describe('cardAbilities parser', () => {
  it('parses multi-block channel card with different timings', () => {
    const text =
      '■【起動メイン】【ターン1回】「剣持刀也」以外の自分の#弾丸を持つライバー1枚をヨコにすることで、このターン中、自分の「剣持刀也」のライバー1枚のパワーをヨコにしたカードのパワー分+する。その後、相手に自分のカラーカード1枚を表にさせる。\n■【トリガー：V】（相手のターン中、指定の自分のカラーカードが表になった時、発動する）\n相手のヨコのライバー1枚は、次の相手のスタートフェイズにタテにならない。';
    const abilities = parseCardAbilitiesFromText(text, 'CHANNEL');
    expect(abilities).toHaveLength(2);
    expect(abilities[0]?.timing).toBe('activate_main');
    expect(abilities[0]?.oncePerTurn).toBe(true);
    expect(abilities[0]?.categories).toContain('power_mod');
    expect(abilities[0]?.categories).toContain('color_control');
    expect(abilities[1]?.timing).toBe('trigger');
    expect(abilities[1]?.oncePerTurn).toBe(false);
    expect(abilities[1]?.triggerColors).toEqual(['V']);
    expect(abilities[1]?.categories).toContain('orientation_control');
  });

  it('handles trigger notation without brackets', () => {
    const text =
      '■【ターン1回】自分のLv2の#特異性を持つライバーがカラーコールした時、相手のカラーカード1枚を表にする。\n■トリガー:V(相手のターン中、指定の自分のカラーカードが表になった時、発動する)\n自分のログのLv2以下の#特異性を持つライバー1枚をヨコで登場させてもよい。';
    const abilities = parseCardAbilitiesFromText(text, 'CHANNEL');
    expect(abilities).toHaveLength(2);
    expect(abilities[0]?.timing).toBe('on_color_call');
    expect(abilities[0]?.oncePerTurn).toBe(true);
    expect(abilities[1]?.timing).toBe('trigger');
    expect(abilities[1]?.triggerColors).toEqual(['V']);
    expect(abilities[1]?.categories).toContain('log_recycle');
    expect(abilities[1]?.categories).toContain('summon');
  });

  it('returns empty abilities for vanilla or limit-only text', () => {
    expect(parseCardAbilitiesFromText('', 'LIVER')).toEqual([]);
    expect(parseCardAbilitiesFromText('【限定:同じ#】', 'LIVER')).toEqual([]);
  });

  it('parses deck rules and setCode', () => {
    const rules = parseDeckRules('【限定:同じ#】\n■【ブロッカー】', 'IO');
    expect(rules.upperLimit).toBe(1);
    expect(rules.limitedSameTag).toBe(true);
    expect(deriveSetCode('NJ-BP01-001')).toBe('BP01');
    expect(deriveSetCode('NJ-SD04-016')).toBe('SD04');
  });
});

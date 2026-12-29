import { describe, expect, it } from 'vitest';
import { CARD_DATABASE } from '../starterCards.ts';
import { canCardActivateMain, EFFECT_REGISTRY } from './index.ts';

describe('Effect Registry Integrity', () => {
  it('レジストリに登録されているすべてのカードIDが CARD_DATABASE に存在する', () => {
    for (const cardId of Object.keys(EFFECT_REGISTRY)) {
      expect(CARD_DATABASE[cardId], `Unknown cardId in registry: ${cardId}`).toBeDefined();
    }
  });

  it('テキストに【起動メイン】を含む全カードが hasActivateMain: true で登録されている', () => {
    const missing: string[] = [];
    for (const card of Object.values(CARD_DATABASE)) {
      if (card.text.includes('起動メイン') && !canCardActivateMain(card.id)) {
        missing.push(`${card.id} (${card.name})`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('全EVENTカードに onEvent ハンドラが登録されている', () => {
    const missing: string[] = [];
    for (const card of Object.values(CARD_DATABASE)) {
      if (card.type === 'event' && !EFFECT_REGISTRY[card.id]?.onEvent) {
        missing.push(`${card.id} (${card.name})`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('全CHANNELカードに onTrigger ハンドラが登録されている', () => {
    const missing: string[] = [];
    for (const card of Object.values(CARD_DATABASE)) {
      if (card.type === 'channel' && !EFFECT_REGISTRY[card.id]?.onTrigger) {
        missing.push(`${card.id} (${card.name})`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('ブロッカー判定が本物のブロッカーのみに限定されている（SPコールやブロッカー封じを誤判定しない）', () => {
    // 本物のブロッカー
    expect(CARD_DATABASE['NJ-SD01-002']?.hasBlocker).toBe(true); // 静凛
    expect(CARD_DATABASE['NJ-SD02-002']?.hasBlocker).toBe(true); // イブラヒム
    expect(CARD_DATABASE['NJ-SD03-003']?.hasBlocker).toBe(true); // 笹木咲
    expect(CARD_DATABASE['NJ-SD04-002']?.hasBlocker).toBe(true); // 加賀美ハヤト
    expect(CARD_DATABASE['NJ-BP01-025']?.hasBlocker).toBe(true); // レン ゾット
    expect(CARD_DATABASE['NJ-BP01-034']?.hasBlocker).toBe(true); // 赤羽葉子

    // 誤判定してはいけないカード
    expect(CARD_DATABASE['NJ-SD01-011']?.hasBlocker).toBe(false); // 樋口楓 (SPコール注釈にブロッカー文言あり)
    expect(CARD_DATABASE['NJ-SD02-007']?.hasBlocker).toBe(false); // エクス・アルビオ (SPコール)
    expect(CARD_DATABASE['NJ-BP01-052']?.hasBlocker).toBe(false); // レイン・パターソン (ブロッカー封じ)
    expect(CARD_DATABASE['NJ-BP01-053']?.hasBlocker).toBe(false); // 赤羽葉子のこわいはなし (イベント)
  });
});

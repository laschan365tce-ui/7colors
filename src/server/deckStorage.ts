import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { CustomDeckData } from '../engine/deckBuilder.ts';

let customDataDir: string | null = null;

export function setDataDir(dir: string): void {
  customDataDir = dir;
}

function getDataDir(): string {
  return customDataDir ?? process.env.SEVEN_COLORS_DATA_DIR ?? join(process.cwd(), 'data');
}

function getDecksFile(): string {
  return join(getDataDir(), 'user_decks.json');
}

interface DeckStore {
  [userName: string]: CustomDeckData[];
}

function ensureDataDir(): void {
  const dir = getDataDir();
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
  }
}

function readStore(): DeckStore {
  try {
    ensureDataDir();
    const decksFile = getDecksFile();
    if (!existsSync(decksFile)) return {};
    const parsed = JSON.parse(readFileSync(decksFile, 'utf-8'));
    return typeof parsed === 'object' && parsed !== null
      ? (parsed as DeckStore)
      : {};
  } catch {
    return {};
  }
}

function writeStore(store: DeckStore): void {
  ensureDataDir();
  writeFileSync(getDecksFile(), JSON.stringify(store, null, 2), 'utf-8');
}

export function loadUserDecks(userName: string): CustomDeckData[] {
  const key = userName.trim() || 'default';
  const store = readStore();
  return Array.isArray(store[key]) ? store[key]! : [];
}

export function saveUserDecks(userName: string, decks: CustomDeckData[]): void {
  const key = userName.trim() || 'default';
  const store = readStore();
  store[key] = decks;
  writeStore(store);
}

export function upsertUserDeck(
  userName: string,
  deck: CustomDeckData,
): CustomDeckData[] {
  const key = userName.trim() || 'default';
  const store = readStore();
  const list = Array.isArray(store[key]) ? store[key]! : [];
  const next = [...list.filter((d) => d.id !== deck.id), deck];
  store[key] = next;
  writeStore(store);
  return next;
}

export function deleteUserDeck(
  userName: string,
  deckId: string,
): CustomDeckData[] {
  const key = userName.trim() || 'default';
  const store = readStore();
  const list = Array.isArray(store[key]) ? store[key]! : [];
  const next = list.filter((d) => d.id !== deckId);
  store[key] = next;
  writeStore(store);
  return next;
}

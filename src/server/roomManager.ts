import type { CustomDeckData } from '../engine/deckBuilder.ts';
import {
  applyAction,
  createGameState,
  getVisibleState,
} from '../engine/gameEngine.ts';
import type {
  GameAction,
  GameState,
  PlayerId,
  RoomSummary,
  VisibleGameState,
} from '../engine/types.ts';

export interface RoomPlayer {
  id: PlayerId;
  socketId: string | null;
  name: string;
  deckId: string;
  customDeck?: CustomDeckData;
  ready: boolean;
}

export interface Room {
  roomId: string;
  players: Partial<Record<PlayerId, RoomPlayer>>;
  gameState: GameState | null;
}

export class RoomManager {
  private rooms = new Map<string, Room>();
  private socketToRoom = new Map<string, { roomId: string; playerId: PlayerId }>();
  private nextAutoRoomSeq = 1;

  private findOrAllocateAutoRoomId(): string {
    for (const [id, room] of this.rooms.entries()) {
      if (room.gameState && room.gameState.phase !== 'gameover') continue;
      const p1Alive = Boolean(room.players.p1?.socketId);
      const p2Alive = Boolean(room.players.p2?.socketId);
      if ((p1Alive && !p2Alive) || (!p1Alive && p2Alive)) {
        return id;
      }
    }
    return `match-${this.nextAutoRoomSeq++}`;
  }

  joinRoom(
    socketId: string,
    rawRoomId: string,
    rawName: string,
    deckId: string,
    customDeck?: CustomDeckData,
  ): { ok: true; room: Room; playerId: PlayerId } | { ok: false; error: string } {
    const name = rawName.trim() || 'プレイヤー';

    // すでに別ルームにいる場合は抜ける
    this.leaveRoom(socketId);

    const trimmed = rawRoomId.trim();
    const roomId = trimmed || this.findOrAllocateAutoRoomId();

    let room = this.rooms.get(roomId);
    if (!room) {
      room = {
        roomId,
        players: {},
        gameState: null,
      };
      this.rooms.set(roomId, room);
    }

    // 切断中の同名プレイヤーがいれば再接続
    for (const pid of ['p1', 'p2'] as const) {
      const existing = room.players[pid];
      if (existing && existing.socketId === null && existing.name === name) {
        existing.socketId = socketId;
        this.socketToRoom.set(socketId, { roomId, playerId: pid });
        return { ok: true, room, playerId: pid };
      }
    }

    // 空き枠に割り当て
    let assigned: PlayerId | null = null;
    if (!room.players.p1) {
      assigned = 'p1';
    } else if (!room.players.p2) {
      assigned = 'p2';
    } else if (room.players.p1.socketId === null) {
      assigned = 'p1';
    } else if (room.players.p2.socketId === null) {
      assigned = 'p2';
    }

    if (!assigned) {
      return { ok: false, error: 'このルームは満員（2名）です。' };
    }

    room.players[assigned] = {
      id: assigned,
      socketId,
      name,
      deckId: deckId || 'SD01',
      customDeck,
      ready: false,
    };
    this.socketToRoom.set(socketId, { roomId, playerId: assigned });

    return { ok: true, room, playerId: assigned };
  }

  leaveRoom(socketId: string): { roomId: string; room?: Room } | null {
    const info = this.socketToRoom.get(socketId);
    if (!info) return null;
    this.socketToRoom.delete(socketId);

    const room = this.rooms.get(info.roomId);
    if (!room) return { roomId: info.roomId };

    const player = room.players[info.playerId];
    if (player && player.socketId === socketId) {
      if (room.gameState && room.gameState.phase !== 'gameover') {
        // 対戦中は再接続できるよう枠を残す
        player.socketId = null;
      } else {
        delete room.players[info.playerId];
      }
    }

    // 両者不在ならルーム削除
    const p1Alive = Boolean(room.players.p1?.socketId);
    const p2Alive = Boolean(room.players.p2?.socketId);
    if (!p1Alive && !p2Alive) {
      this.rooms.delete(info.roomId);
      return { roomId: info.roomId };
    }

    return { roomId: info.roomId, room };
  }

  getSocketContext(socketId: string): { room: Room; playerId: PlayerId } | null {
    const info = this.socketToRoom.get(socketId);
    if (!info) return null;
    const room = this.rooms.get(info.roomId);
    if (!room) return null;
    return { room, playerId: info.playerId };
  }

  selectDeck(
    socketId: string,
    deckId: string,
    customDeck?: CustomDeckData,
  ): Room | null {
    const ctx = this.getSocketContext(socketId);
    if (!ctx) return null;
    if (ctx.room.gameState && ctx.room.gameState.phase !== 'gameover') {
      return null;
    }
    const p = ctx.room.players[ctx.playerId];
    if (!p) return null;
    p.deckId = deckId;
    p.customDeck = customDeck;
    p.ready = false;
    return ctx.room;
  }

  toggleReady(socketId: string): { room: Room; startedNow: boolean } | null {
    const ctx = this.getSocketContext(socketId);
    if (!ctx) return null;
    if (ctx.room.gameState && ctx.room.gameState.phase !== 'gameover') {
      return null;
    }
    const p = ctx.room.players[ctx.playerId];
    if (!p) return null;
    p.ready = !p.ready;

    const p1 = ctx.room.players.p1;
    const p2 = ctx.room.players.p2;
    let startedNow = false;

    if (p1 && p2 && p1.ready && p2.ready) {
      ctx.room.gameState = createGameState({
        p1Name: p1.name,
        p2Name: p2.name,
        p1DeckId: p1.deckId,
        p2DeckId: p2.deckId,
        p1CustomDeck: p1.customDeck,
        p2CustomDeck: p2.customDeck,
      });
      startedNow = true;
    }

    return { room: ctx.room, startedNow };
  }

  rematch(socketId: string): Room | null {
    const ctx = this.getSocketContext(socketId);
    if (!ctx) return null;
    const p1 = ctx.room.players.p1;
    const p2 = ctx.room.players.p2;
    if (!p1 || !p2) return null;

    ctx.room.gameState = createGameState({
      p1Name: p1.name,
      p2Name: p2.name,
      p1DeckId: p1.deckId,
      p2DeckId: p2.deckId,
      p1CustomDeck: p1.customDeck,
      p2CustomDeck: p2.customDeck,
    });
    return ctx.room;
  }

  handleAction(
    socketId: string,
    action: GameAction,
  ): { ok: true; room: Room } | { ok: false; error: string } {
    const ctx = this.getSocketContext(socketId);
    if (!ctx) {
      return { ok: false, error: 'ルームに参加していません。' };
    }
    if (!ctx.room.gameState) {
      return { ok: false, error: '対戦が開始されていません。' };
    }
    if (action.playerId !== ctx.playerId) {
      return { ok: false, error: '不正なプレイヤーIDの操作です。' };
    }

    const result = applyAction(ctx.room.gameState, action);
    if (!result.ok) {
      return { ok: false, error: result.error ?? '操作に失敗しました。' };
    }
    ctx.room.gameState = result.state;
    return { ok: true, room: ctx.room };
  }

  toSummary(room: Room): RoomSummary {
    const players: RoomSummary['players'] = [];
    for (const pid of ['p1', 'p2'] as const) {
      const p = room.players[pid];
      if (p) {
        players.push({
          id: p.id,
          name: p.name,
          deckId: p.deckId,
          ready: p.ready,
          connected: p.socketId !== null,
        });
      }
    }
    return {
      roomId: room.roomId,
      players,
      started: room.gameState !== null,
    };
  }

  getVisibleStates(room: Room): { socketId: string; state: VisibleGameState }[] {
    if (!room.gameState) return [];
    const results: { socketId: string; state: VisibleGameState }[] = [];
    for (const pid of ['p1', 'p2'] as const) {
      const p = room.players[pid];
      if (p?.socketId) {
        results.push({
          socketId: p.socketId,
          state: getVisibleState(room.gameState, pid),
        });
      }
    }
    return results;
  }
}

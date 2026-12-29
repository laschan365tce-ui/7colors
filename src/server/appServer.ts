import { existsSync, readFileSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, resolve } from 'node:path';
import { Server } from 'socket.io';
import type { CardRecord } from '../engine/cardAbilities.ts';
import type { CustomDeckData } from '../engine/deckBuilder.ts';
import type { GameAction } from '../engine/types.ts';
import {
  deleteCard,
  loadCardCatalog,
  resetCustomOverride,
  resolveCardImageFile,
  resolveMobileCardImageFile,
  saveUploadedCardImage,
  setCardDataDir,
  syncServerCardDatabase,
  upsertCustomCard,
} from './cardStorage.ts';
import {
  deleteUserDeck,
  loadUserDecks,
  saveUserDecks,
  setDataDir,
  upsertUserDeck,
} from './deckStorage.ts';
import { syncOfficialCards } from './officialSync.ts';
import { RoomManager, type Room } from './roomManager.ts';

const mobileImageCache = new Map<string, Buffer>();

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
};

export interface StartAppServerOptions {
  port?: number;
  host?: string;
  staticDir?: string;
  dataDir?: string;
}

export interface RunningAppServer {
  httpServer: HttpServer;
  io: Server;
  port: number;
  close: () => Promise<void>;
}

function tryServeStatic(
  staticRoot: string,
  pathname: string,
  res: import('node:http').ServerResponse,
): boolean {
  let decodedPath: string;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return false;
  }

  const normalizedRoot = resolve(staticRoot);
  const relativePath = decodedPath.replace(/^\/+/, '');
  const candidate = resolve(normalizedRoot, relativePath || 'index.html');

  // Prevent path traversal outside staticRoot
  if (
    candidate !== normalizedRoot &&
    !candidate.startsWith(normalizedRoot + '\\') &&
    !candidate.startsWith(normalizedRoot + '/')
  ) {
    return false;
  }

  let filePath = candidate;
  if (existsSync(filePath) && statSync(filePath).isDirectory()) {
    filePath = join(filePath, 'index.html');
  }

  if (!existsSync(filePath) || !statSync(filePath).isFile()) {
    // SPA fallback for routes without a file extension
    if (!extname(decodedPath)) {
      const indexFile = join(normalizedRoot, 'index.html');
      if (existsSync(indexFile)) {
        filePath = indexFile;
      } else {
        return false;
      }
    } else {
      return false;
    }
  }

  const ext = extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
  const body = readFileSync(filePath);
  res.writeHead(200, { 'Content-Type': contentType });
  res.end(body);
  return true;
}

export function startAppServer(
  options: StartAppServerOptions = {},
): Promise<RunningAppServer> {
  if (options.dataDir) {
    setDataDir(options.dataDir);
    setCardDataDir(options.dataDir);
  }
  syncServerCardDatabase();

  const requestedPort = options.port ?? Number(process.env.PORT ?? 3001);
  const host = options.host;
  const staticDir = options.staticDir;

  function readJsonBody<T>(
    req: import('node:http').IncomingMessage,
    maxBytes = 15 * 1024 * 1024,
  ): Promise<T> {
    return new Promise((resolveBody, rejectBody) => {
      let size = 0;
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer | string) => {
        const buf = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
        size += buf.length;
        if (size > maxBytes) {
          rejectBody(new Error('Payload too large'));
          req.destroy();
          return;
        }
        chunks.push(buf);
      });
      req.on('end', () => {
        try {
          const text = Buffer.concat(chunks).toString('utf-8');
          resolveBody((text ? JSON.parse(text) : {}) as T);
        } catch (err) {
          rejectBody(err);
        }
      });
      req.on('error', rejectBody);
    });
  }

  const httpServer = createServer((req, res) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const parsedUrl = new URL(
      req.url ?? '/',
      `http://localhost:${requestedPort || 3001}`,
    );

    if (parsedUrl.pathname === '/api/health') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, service: '7colors-server' }));
      return;
    }

    if (parsedUrl.pathname === '/api/decks' && req.method === 'GET') {
      const user = parsedUrl.searchParams.get('user') ?? 'default';
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ decks: loadUserDecks(user) }));
      return;
    }

    if (parsedUrl.pathname === '/api/decks' && req.method === 'POST') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        try {
          const payload = JSON.parse(body) as {
            user?: string;
            action?: 'upsert' | 'delete' | 'replace';
            deck?: CustomDeckData;
            deckId?: string;
            decks?: CustomDeckData[];
          };
          const user = payload.user ?? 'default';
          let result: CustomDeckData[];
          if (payload.action === 'upsert' && payload.deck) {
            result = upsertUserDeck(user, payload.deck);
          } else if (payload.action === 'delete' && payload.deckId) {
            result = deleteUserDeck(user, payload.deckId);
          } else {
            result = payload.decks ?? [];
            saveUserDecks(user, result);
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, decks: result }));
        } catch {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: false, error: 'Invalid JSON' }));
        }
      });
      return;
    }

    if (parsedUrl.pathname === '/api/cards' && req.method === 'GET') {
      const catalog = loadCardCatalog();
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, ...catalog }));
      return;
    }

    if (parsedUrl.pathname === '/api/cards' && req.method === 'POST') {
      void readJsonBody<{
        action?: 'upsert' | 'delete' | 'reset';
        card?: Partial<CardRecord>;
        cardNumber?: string;
      }>(req)
        .then((payload) => {
          let catalog;
          if (payload.action === 'delete' && payload.cardNumber) {
            catalog = deleteCard(payload.cardNumber);
          } else if (payload.action === 'reset' && payload.cardNumber) {
            catalog = resetCustomOverride(payload.cardNumber);
          } else if (payload.card) {
            catalog = upsertCustomCard(payload.card);
          } else {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ ok: false, error: 'Invalid card action' }));
            return;
          }
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, ...catalog }));
        })
        .catch((err) => {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : 'Invalid request',
            }),
          );
        });
      return;
    }

    if (parsedUrl.pathname === '/api/cards/upload-image' && req.method === 'POST') {
      void readJsonBody<{ managementNo?: string; dataUrl?: string }>(req)
        .then((payload) => {
          if (!payload.managementNo || !payload.dataUrl) {
            res.writeHead(400, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                ok: false,
                error: 'managementNo と dataUrl は必須です',
              }),
            );
            return;
          }
          const saved = saveUploadedCardImage(payload.managementNo, payload.dataUrl);
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, ...saved }));
        })
        .catch((err) => {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : 'Upload failed',
            }),
          );
        });
      return;
    }

    if (parsedUrl.pathname === '/api/cards/sync-official' && req.method === 'POST') {
      void readJsonBody<{ updateExisting?: boolean; downloadImages?: boolean }>(req)
        .then(async (payload) => {
          const summary = await syncOfficialCards({
            updateExisting: Boolean(payload.updateExisting),
            downloadImages: payload.downloadImages !== false,
          });
          const catalog = loadCardCatalog();
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ ok: true, summary, ...catalog }));
        })
        .catch((err) => {
          res.writeHead(500, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              ok: false,
              error: err instanceof Error ? err.message : 'Official sync failed',
            }),
          );
        });
      return;
    }

    if (req.method === 'GET' && parsedUrl.pathname.startsWith('/cards_mobile/')) {
      const filename = decodeURIComponent(
        parsedUrl.pathname.slice('/cards_mobile/'.length),
      );
      const resolved = resolveMobileCardImageFile(filename, staticDir);
      if (resolved) {
        const cached = mobileImageCache.get(resolved);
        const ext = extname(resolved).toLowerCase();
        const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
        if (cached) {
          res.writeHead(200, {
            'Content-Type': contentType,
            'Content-Length': cached.length,
            'Cache-Control': 'public, max-age=2592000, immutable',
          });
          res.end(cached);
          return;
        }
        void readFile(resolved)
          .then((buf) => {
            if (ext === '.webp' && mobileImageCache.size < 600) {
              mobileImageCache.set(resolved, buf);
            }
            res.writeHead(200, {
              'Content-Type': contentType,
              'Content-Length': buf.length,
              'Cache-Control': 'public, max-age=2592000, immutable',
            });
            res.end(buf);
          })
          .catch(() => {
            if (!res.headersSent) {
              res.writeHead(404);
              res.end('Not found');
            }
          });
        return;
      }
    }

    if (req.method === 'GET' && parsedUrl.pathname.startsWith('/cards/')) {
      const filename = decodeURIComponent(parsedUrl.pathname.slice('/cards/'.length));
      const resolved = resolveCardImageFile(filename, staticDir);
      if (resolved) {
        const ext = extname(resolved).toLowerCase();
        const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
        void readFile(resolved)
          .then((buf) => {
            res.writeHead(200, {
              'Content-Type': contentType,
              'Content-Length': buf.length,
              'Cache-Control': 'public, max-age=604800',
            });
            res.end(buf);
          })
          .catch(() => {
            if (!res.headersSent) {
              res.writeHead(404);
              res.end('Not found');
            }
          });
        return;
      }
    }

    if (staticDir && req.method === 'GET') {
      if (tryServeStatic(staticDir, parsedUrl.pathname, res)) {
        return;
      }
    }

    res.writeHead(404);
    res.end('Not found');
  });

  const io = new Server(httpServer, {
    cors: {
      origin: '*',
    },
  });

  const roomManager = new RoomManager();

  function broadcastRoom(room: Room): void {
    const summary = roomManager.toSummary(room);
    for (const pid of ['p1', 'p2'] as const) {
      const p = room.players[pid];
      if (p?.socketId) {
        io.to(p.socketId).emit('room:update', {
          room: summary,
          yourPlayerId: pid,
        });
      }
    }
  }

  function broadcastGameState(room: Room): void {
    for (const { socketId, state } of roomManager.getVisibleStates(room)) {
      io.to(socketId).emit('game:state', state);
    }
  }

  io.on('connection', (socket) => {
    socket.on(
      'room:join',
      (payload: {
        roomId: string;
        name: string;
        deckId: string;
        customDeck?: CustomDeckData;
      }) => {
        const res = roomManager.joinRoom(
          socket.id,
          payload.roomId ?? '',
          payload.name ?? 'プレイヤー',
          payload.deckId ?? 'SD01',
          payload.customDeck,
        );
        if (!res.ok) {
          socket.emit('game:error', res.error);
          return;
        }
        broadcastRoom(res.room);
        if (res.room.gameState) {
          broadcastGameState(res.room);
        }
      },
    );

    socket.on(
      'room:selectDeck',
      (payload: { deckId: string; customDeck?: CustomDeckData }) => {
        const room = roomManager.selectDeck(
          socket.id,
          payload.deckId,
          payload.customDeck,
        );
        if (room) {
          broadcastRoom(room);
        }
      },
    );

    socket.on('room:ready', () => {
      const res = roomManager.toggleReady(socket.id);
      if (!res) return;
      broadcastRoom(res.room);
      if (res.startedNow) {
        broadcastGameState(res.room);
      }
    });

    socket.on('game:action', (action: GameAction) => {
      const res = roomManager.handleAction(socket.id, action);
      if (!res.ok) {
        socket.emit('game:error', res.error);
        return;
      }
      broadcastGameState(res.room);
    });

    socket.on('room:rematch', () => {
      const room = roomManager.rematch(socket.id);
      if (!room) return;
      broadcastRoom(room);
      broadcastGameState(room);
    });

    socket.on('room:leave', () => {
      const res = roomManager.leaveRoom(socket.id);
      if (res?.room) {
        broadcastRoom(res.room);
      }
    });

    socket.on('disconnect', () => {
      const res = roomManager.leaveRoom(socket.id);
      if (res?.room) {
        broadcastRoom(res.room);
      }
    });
  });

  return new Promise<RunningAppServer>((resolvePromise, rejectPromise) => {
    httpServer.once('error', rejectPromise);
    const onListening = () => {
      httpServer.off('error', rejectPromise);
      const addr = httpServer.address() as AddressInfo | null;
      const actualPort = addr?.port ?? requestedPort;
      resolvePromise({
        httpServer,
        io,
        port: actualPort,
        close: () =>
          new Promise<void>((resClose) => {
            io.close(() => {
              httpServer.close(() => resClose());
            });
          }),
      });
    };

    if (host) {
      httpServer.listen(requestedPort, host, onListening);
    } else {
      httpServer.listen(requestedPort, onListening);
    }
  });
}

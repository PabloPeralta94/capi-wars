import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { Server, type Socket } from 'socket.io';
import { RoomManager, type Room, type Seat } from './rooms.js';

const PORT = Number(process.env.PORT ?? 3000);
const publicDir = fileURLToPath(new URL('../public', import.meta.url));

const app = express();
app.disable('x-powered-by');
app.use(express.static(publicDir));
app.get('/health', (_req, res) => {
  res.json({ ok: true, rooms: rooms.size });
});

const httpServer = createServer(app);
const io = new Server(httpServer, {
  maxHttpBufferSize: 10_000, // los mensajes del juego son chicos
});
const rooms = new RoomManager();

interface SocketData {
  roomId?: string;
  seat?: Seat;
}
type GameSocket = Socket<any, any, any, SocketData>;
type Ack = (res: { ok: boolean; error?: string; [k: string]: unknown }) => void;

const safeAck = (ack: unknown): Ack => (typeof ack === 'function' ? (ack as Ack) : () => {});

/** Manda a cada jugador su propia vista de la sala. */
function broadcast(room: Room): void {
  room.players.forEach((p, seat) => {
    if (p?.socketId) io.to(p.socketId).emit('state', room.viewFor(seat as Seat));
  });
}

function seatIn(socket: GameSocket): { room: Room; seat: Seat } | null {
  const room = rooms.get(socket.data.roomId);
  const seat = socket.data.seat;
  return room && seat !== undefined ? { room, seat } : null;
}

function enterRoom(socket: GameSocket, room: Room, token: unknown, ack: Ack): void {
  const res = room.join(socket.id, token);
  if (!res.ok) return ack(res);
  socket.data.roomId = room.id;
  socket.data.seat = res.seat;
  if (res.replaced) {
    // El mismo jugador abrió la partida en otro lado: la conexión vieja queda afuera.
    const old = io.sockets.sockets.get(res.replaced) as GameSocket | undefined;
    if (old) {
      old.data.roomId = undefined;
      old.data.seat = undefined;
      old.emit('kicked', { reason: 'Abriste esta partida en otra pestaña o dispositivo.' });
    }
  }
  ack({ ok: true, roomId: room.id, token: res.token });
  broadcast(room);
}

io.on('connection', (socket: GameSocket) => {
  socket.on('room:create', (_payload: unknown, rawAck: unknown) => {
    const ack = safeAck(rawAck);
    if (socket.data.roomId) return ack({ ok: false, error: 'Ya estás en una sala.' });
    const room = rooms.create();
    if (!room) return ack({ ok: false, error: 'El servidor está lleno, probá en un rato.' });
    enterRoom(socket, room, undefined, ack);
  });

  socket.on('room:join', (payload: { roomId?: unknown; token?: unknown } | undefined, rawAck: unknown) => {
    const ack = safeAck(rawAck);
    const room = rooms.get(payload?.roomId);
    if (!room) return ack({ ok: false, error: 'Esa sala no existe o ya expiró.' });
    if (socket.data.roomId && socket.data.roomId !== room.id) {
      return ack({ ok: false, error: 'Ya estás en otra sala.' });
    }
    enterRoom(socket, room, payload?.token, ack);
  });

  socket.on('ships:place', (payload: { ships?: unknown } | undefined, rawAck: unknown) => {
    const ack = safeAck(rawAck);
    const ctx = seatIn(socket);
    if (!ctx) return ack({ ok: false, error: 'No estás en una sala.' });
    const res = ctx.room.placeShips(ctx.seat, payload?.ships);
    ack(res);
    if (res.ok) broadcast(ctx.room);
  });

  socket.on('shot:fire', (payload: { x?: unknown; y?: unknown } | undefined, rawAck: unknown) => {
    const ack = safeAck(rawAck);
    const ctx = seatIn(socket);
    if (!ctx) return ack({ ok: false, error: 'No estás en una sala.' });
    const res = ctx.room.fire(ctx.seat, payload?.x, payload?.y);
    ack(res);
    if (res.ok) broadcast(ctx.room);
  });

  socket.on('game:rematch', (_payload: unknown, rawAck: unknown) => {
    const ack = safeAck(rawAck);
    const ctx = seatIn(socket);
    if (!ctx) return ack({ ok: false, error: 'No estás en una sala.' });
    const res = ctx.room.requestRematch(ctx.seat);
    ack(res);
    if (res.ok) broadcast(ctx.room);
  });

  socket.on('disconnect', () => {
    const room = rooms.get(socket.data.roomId);
    if (room && room.disconnect(socket.id) !== null) broadcast(room);
  });
});

// Limpieza periódica de salas abandonadas.
setInterval(() => rooms.sweep(), 60_000).unref();

httpServer.listen(PORT, () => {
  console.log(`🏴‍☠️  Capi Wars escuchando en http://localhost:${PORT}`);
});

// Salas de juego: estado autoritativo del servidor y la vista que recibe cada jugador.

import { randomInt, randomUUID } from 'node:crypto';
import {
  FLEET,
  SIZE,
  allSunk,
  fireAt,
  isSunk,
  parseKey,
  shipAt,
  validatePlacement,
  type Board,
  type Ship,
  type ShotResult,
} from './game.js';

export type Seat = 0 | 1;
export type Phase = 'placing' | 'battle' | 'over';

interface Player {
  token: string;
  socketId: string | null;
  disconnectedAt: number | null;
  ready: boolean;
  wantsRematch: boolean;
  board: Board;
}

export interface LastShot {
  by: 'you' | 'opponent';
  x: number;
  y: number;
  result: ShotResult;
  shipName?: string;
}

/** Lo que ve un jugador: nunca incluye los barcos del rival hasta que termina la partida. */
export interface PlayerView {
  roomId: string;
  phase: Phase;
  size: number;
  fleet: typeof FLEET;
  yourTurn: boolean;
  winner: 'you' | 'opponent' | null;
  you: {
    ready: boolean;
    wantsRematch: boolean;
    ships: Ship[];
    shotsReceived: { x: number; y: number; hit: boolean }[];
  };
  opponent: { connected: boolean; ready: boolean; wantsRematch: boolean } | null;
  enemy: {
    shots: { x: number; y: number; hit: boolean }[];
    sunk: Ship[];
    /** Solo se revela al terminar la partida. */
    revealed: Ship[];
  };
  lastShot: LastShot | null;
}

type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I para que sea fácil de dictar
const emptyBoard = (): Board => ({ ships: [], shotsReceived: new Set() });

export class Room {
  readonly createdAt = Date.now();
  phase: Phase = 'placing';
  turn: Seat = 0;
  /** Quién arranca la próxima batalla; null = al azar. */
  nextStarter: Seat | null = null;
  winner: Seat | null = null;
  lastShot: { by: Seat; x: number; y: number; result: ShotResult; shipName?: string } | null = null;
  players: [Player | null, Player | null] = [null, null];

  constructor(readonly id: string) {}

  /**
   * Entra a la sala. Orden de prioridad:
   * 1. Token válido → recupera su lugar (reconexión, recarga, volver a abrir el link).
   *    Si ese lugar está activo en otra pestaña y hay un lugar libre, se trata como un jugador nuevo
   *    (dos pestañas del mismo navegador = dos jugadores). Si no hay lugar libre, la nueva conexión
   *    reemplaza a la anterior y se devuelve `replaced` para avisarle.
   * 2. Lugar libre → jugador nuevo.
   * 3. Sala llena pero con un jugador desconectado → se retoma ese lugar. Cubre el caso de volver
   *    desde un navegador que perdió el token (por ejemplo, el navegador interno de WhatsApp).
   */
  join(socketId: string, token?: unknown): Result<{ seat: Seat; token: string; replaced?: string }> {
    const free = this.players.findIndex((p) => p === null);

    if (typeof token === 'string') {
      const seat = this.players.findIndex((p) => p?.token === token);
      if (seat === 0 || seat === 1) {
        const p = this.players[seat]!;
        const activeElsewhere = p.socketId !== null && p.socketId !== socketId;
        if (!(activeElsewhere && free !== -1)) {
          const replaced = activeElsewhere ? p.socketId! : undefined;
          p.socketId = socketId;
          p.disconnectedAt = null;
          return { ok: true, seat, token: p.token, replaced };
        }
      }
    }

    if (free !== 0 && free !== 1) {
      const gone = this.players.findIndex((p) => p !== null && p.socketId === null);
      if (gone === 0 || gone === 1) {
        const p = this.players[gone]!;
        p.token = randomUUID(); // el token viejo deja de valer
        p.socketId = socketId;
        p.disconnectedAt = null;
        return { ok: true, seat: gone, token: p.token };
      }
      return { ok: false, error: 'La sala está llena: ya hay dos jugadores conectados.' };
    }
    const player: Player = {
      token: randomUUID(),
      socketId,
      disconnectedAt: null,
      ready: false,
      wantsRematch: false,
      board: emptyBoard(),
    };
    this.players[free] = player;
    return { ok: true, seat: free, token: player.token };
  }

  disconnect(socketId: string): Seat | null {
    const seat = this.players.findIndex((p) => p?.socketId === socketId);
    if (seat !== 0 && seat !== 1) return null;
    const p = this.players[seat]!;
    p.socketId = null;
    p.disconnectedAt = Date.now();
    return seat;
  }

  placeShips(seat: Seat, ships: unknown): Result {
    if (this.phase !== 'placing') return { ok: false, error: 'La batalla ya empezó.' };
    const me = this.players[seat]!;
    if (me.ready) return { ok: false, error: 'Ya confirmaste tu flota.' };
    const v = validatePlacement(ships);
    if (!v.ok) return v;
    me.board = { ships: v.ships, shotsReceived: new Set() };
    me.ready = true;
    this.maybeStartBattle();
    return { ok: true };
  }

  fire(seat: Seat, x: unknown, y: unknown): Result {
    if (this.phase !== 'battle') return { ok: false, error: 'No hay batalla en curso.' };
    if (this.turn !== seat) return { ok: false, error: 'No es tu turno.' };
    const enemy = this.players[1 - seat]!;
    const out = fireAt(enemy.board, x, y);
    if (!out.ok) return out;

    const def = out.ship ? FLEET.find((f) => f.id === out.ship!.id) : undefined;
    this.lastShot = { by: seat, x: x as number, y: y as number, result: out.result, shipName: def?.name };

    if (allSunk(enemy.board)) {
      this.phase = 'over';
      this.winner = seat;
    } else {
      // Regla clásica: los turnos se alternan después de cada disparo.
      this.turn = (1 - seat) as Seat;
    }
    return { ok: true };
  }

  requestRematch(seat: Seat): Result {
    if (this.phase !== 'over') return { ok: false, error: 'La partida no terminó.' };
    this.players[seat]!.wantsRematch = true;
    if (this.players.every((p) => p?.wantsRematch)) {
      const loser = this.winner === null ? 0 : ((1 - this.winner) as Seat);
      for (const p of this.players) {
        p!.board = emptyBoard();
        p!.ready = false;
        p!.wantsRematch = false;
      }
      this.phase = 'placing';
      this.winner = null;
      this.lastShot = null;
      this.nextStarter = loser; // quien perdió arranca la revancha
    }
    return { ok: true };
  }

  private maybeStartBattle(): void {
    if (this.players.every((p) => p?.ready)) {
      this.phase = 'battle';
      this.turn = this.nextStarter ?? (randomInt(2) as Seat);
      this.nextStarter = null;
    }
  }

  isAbandoned(now: number, graceMs: number): boolean {
    return this.players.every((p) => p === null || (p.socketId === null && now - (p.disconnectedAt ?? now) > graceMs));
  }

  viewFor(seat: Seat): PlayerView {
    const me = this.players[seat]!;
    const opp = this.players[1 - seat];
    const shotsOn = (board: Board) =>
      [...board.shotsReceived].map((k) => {
        const [x, y] = parseKey(k);
        return { x, y, hit: shipAt(board, x, y) !== undefined };
      });
    const enemyBoard = opp?.board ?? emptyBoard();
    const sunk = enemyBoard.ships.filter((s) => isSunk(enemyBoard, s));

    return {
      roomId: this.id,
      phase: this.phase,
      size: SIZE,
      fleet: FLEET,
      yourTurn: this.phase === 'battle' && this.turn === seat,
      winner: this.winner === null ? null : this.winner === seat ? 'you' : 'opponent',
      you: {
        ready: me.ready,
        wantsRematch: me.wantsRematch,
        ships: me.board.ships,
        shotsReceived: shotsOn(me.board),
      },
      opponent: opp ? { connected: opp.socketId !== null, ready: opp.ready, wantsRematch: opp.wantsRematch } : null,
      enemy: {
        shots: shotsOn(enemyBoard),
        sunk,
        revealed: this.phase === 'over' ? enemyBoard.ships : [],
      },
      lastShot: this.lastShot
        ? { ...this.lastShot, by: this.lastShot.by === seat ? 'you' : 'opponent' }
        : null,
    };
  }
}

export class RoomManager {
  private rooms = new Map<string, Room>();

  constructor(private readonly maxRooms = 1000) {}

  create(): Room | null {
    if (this.rooms.size >= this.maxRooms) return null;
    let id: string;
    do {
      id = Array.from({ length: 6 }, () => ROOM_ALPHABET[randomInt(ROOM_ALPHABET.length)]).join('');
    } while (this.rooms.has(id));
    const room = new Room(id);
    this.rooms.set(id, room);
    return room;
  }

  get(id: unknown): Room | undefined {
    return typeof id === 'string' ? this.rooms.get(id.toUpperCase()) : undefined;
  }

  /** Borra salas abandonadas o muy viejas. Devuelve cuántas borró. */
  sweep(now = Date.now(), graceMs = 10 * 60_000, maxAgeMs = 24 * 60 * 60_000): number {
    let removed = 0;
    for (const [id, room] of this.rooms) {
      if (room.isAbandoned(now, graceMs) || now - room.createdAt > maxAgeMs) {
        this.rooms.delete(id);
        removed++;
      }
    }
    return removed;
  }

  get size(): number {
    return this.rooms.size;
  }
}

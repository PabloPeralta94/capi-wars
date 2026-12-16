// Lógica pura del juego: sin sockets ni estado global, fácil de testear.

export const SIZE = 10;

export type Dir = 'h' | 'v';

export interface ShipDef {
  id: string;
  name: string;
  len: number;
}

export const FLEET: readonly ShipDef[] = [
  { id: 'galeon', name: 'Galeón del Capitán Carpincho', len: 5 },
  { id: 'fragata', name: 'Fragata Hierba Mojada', len: 4 },
  { id: 'bergantin', name: 'Bergantín Siesta Eterna', len: 3 },
  { id: 'balandra', name: 'Balandra Mate Amargo', len: 3 },
  { id: 'bote', name: 'Bote Chapuzón', len: 2 },
];

const FLEET_BY_ID = new Map(FLEET.map((s) => [s.id, s]));

export interface Ship {
  id: string;
  x: number;
  y: number;
  dir: Dir;
}

export type ShotResult = 'agua' | 'tocado' | 'hundido';

export interface Board {
  ships: Ship[];
  /** Celdas donde disparó el rival, como "x,y". */
  shotsReceived: Set<string>;
}

export const cellKey = (x: number, y: number): string => `${x},${y}`;

export function parseKey(key: string): [number, number] {
  const [x, y] = key.split(',').map(Number);
  return [x ?? 0, y ?? 0];
}

export function shipLength(id: string): number {
  const def = FLEET_BY_ID.get(id);
  if (!def) throw new Error(`Barco desconocido: ${id}`);
  return def.len;
}

export function shipCells(ship: Ship): [number, number][] {
  const len = shipLength(ship.id);
  const cells: [number, number][] = [];
  for (let i = 0; i < len; i++) {
    cells.push(ship.dir === 'h' ? [ship.x + i, ship.y] : [ship.x, ship.y + i]);
  }
  return cells;
}

const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

export function inBounds(x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < SIZE && y < SIZE;
}

/**
 * Valida una flota enviada por el cliente (datos no confiables).
 * Devuelve la flota normalizada o un mensaje de error.
 */
export function validatePlacement(input: unknown): { ok: true; ships: Ship[] } | { ok: false; error: string } {
  if (!Array.isArray(input) || input.length !== FLEET.length) {
    return { ok: false, error: `Tenés que ubicar los ${FLEET.length} barcos.` };
  }
  const seenIds = new Set<string>();
  const occupied = new Set<string>();
  const ships: Ship[] = [];

  for (const raw of input) {
    if (typeof raw !== 'object' || raw === null) return { ok: false, error: 'Barco inválido.' };
    const { id, x, y, dir } = raw as Record<string, unknown>;
    if (typeof id !== 'string' || !FLEET_BY_ID.has(id)) return { ok: false, error: 'Barco desconocido.' };
    if (seenIds.has(id)) return { ok: false, error: 'Barco repetido.' };
    if (!isInt(x) || !isInt(y) || (dir !== 'h' && dir !== 'v')) return { ok: false, error: 'Posición inválida.' };
    seenIds.add(id);

    const ship: Ship = { id, x, y, dir };
    for (const [cx, cy] of shipCells(ship)) {
      if (!inBounds(cx, cy)) return { ok: false, error: 'Hay un barco fuera del mapa.' };
      const k = cellKey(cx, cy);
      if (occupied.has(k)) return { ok: false, error: 'Hay barcos superpuestos.' };
      occupied.add(k);
    }
    ships.push(ship);
  }
  return { ok: true, ships };
}

export function shipAt(board: Board, x: number, y: number): Ship | undefined {
  return board.ships.find((s) => shipCells(s).some(([cx, cy]) => cx === x && cy === y));
}

export function isSunk(board: Board, ship: Ship): boolean {
  return shipCells(ship).every(([x, y]) => board.shotsReceived.has(cellKey(x, y)));
}

export function allSunk(board: Board): boolean {
  return board.ships.length > 0 && board.ships.every((s) => isSunk(board, s));
}

export type FireOutcome =
  | { ok: true; result: ShotResult; ship?: Ship }
  | { ok: false; error: string };

/** Dispara sobre el tablero del rival. Muta `board.shotsReceived`. */
export function fireAt(board: Board, x: unknown, y: unknown): FireOutcome {
  if (!isInt(x) || !isInt(y) || !inBounds(x, y)) return { ok: false, error: 'Disparo fuera del mapa.' };
  const k = cellKey(x, y);
  if (board.shotsReceived.has(k)) return { ok: false, error: 'Ya disparaste ahí.' };
  board.shotsReceived.add(k);

  const ship = shipAt(board, x, y);
  if (!ship) return { ok: true, result: 'agua' };
  return { ok: true, result: isSunk(board, ship) ? 'hundido' : 'tocado', ship };
}

/** Ubica la flota al azar. `rand` es inyectable para tests. */
export function randomPlacement(rand: () => number = Math.random): Ship[] {
  for (;;) {
    const ships: Ship[] = [];
    const occupied = new Set<string>();
    let failed = false;
    for (const def of FLEET) {
      let placed = false;
      for (let attempt = 0; attempt < 200 && !placed; attempt++) {
        const dir: Dir = rand() < 0.5 ? 'h' : 'v';
        const maxX = dir === 'h' ? SIZE - def.len : SIZE - 1;
        const maxY = dir === 'v' ? SIZE - def.len : SIZE - 1;
        const ship: Ship = { id: def.id, x: Math.floor(rand() * (maxX + 1)), y: Math.floor(rand() * (maxY + 1)), dir };
        const cells = shipCells(ship).map(([cx, cy]) => cellKey(cx, cy));
        if (cells.every((c) => !occupied.has(c))) {
          cells.forEach((c) => occupied.add(c));
          ships.push(ship);
          placed = true;
        }
      }
      if (!placed) {
        failed = true;
        break;
      }
    }
    if (!failed) return ships;
  }
}

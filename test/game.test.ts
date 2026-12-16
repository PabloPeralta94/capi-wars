import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FLEET, SIZE, fireAt, randomPlacement, shipCells, validatePlacement, type Board, type Ship } from '../src/game.js';
import { Room } from '../src/rooms.js';

// Flota fija: cada barco en su propia fila, desde la columna 0.
const fixedFleet = (): Ship[] => FLEET.map((f, i) => ({ id: f.id, x: 0, y: i * 2, dir: 'h' }));

test('validatePlacement acepta una flota válida', () => {
  const v = validatePlacement(fixedFleet());
  assert.equal(v.ok, true);
});

test('validatePlacement rechaza barcos fuera del mapa, superpuestos, repetidos o faltantes', () => {
  const out = fixedFleet();
  out[0] = { ...out[0]!, x: SIZE - 2 };
  assert.equal(validatePlacement(out).ok, false);

  const overlap = fixedFleet();
  overlap[1] = { ...overlap[1]!, y: 0 };
  assert.equal(validatePlacement(overlap).ok, false);

  const dup = fixedFleet();
  dup[1] = { ...dup[1]!, id: dup[0]!.id };
  assert.equal(validatePlacement(dup).ok, false);

  assert.equal(validatePlacement(fixedFleet().slice(1)).ok, false);
  assert.equal(validatePlacement('hola').ok, false);
  assert.equal(validatePlacement([{ id: 'galeon', x: '0', y: 0, dir: 'h' }]).ok, false);
});

test('fireAt: agua, tocado, hundido y disparo repetido', () => {
  const board: Board = { ships: fixedFleet(), shotsReceived: new Set() };
  assert.deepEqual(fireAt(board, 9, 9), { ok: true, result: 'agua' });
  const bote = board.ships.find((s) => s.id === 'bote')!;
  const [[x1, y1], [x2, y2]] = shipCells(bote) as [[number, number], [number, number]];
  assert.equal((fireAt(board, x1, y1) as { result: string }).result, 'tocado');
  assert.equal((fireAt(board, x2, y2) as { result: string }).result, 'hundido');
  assert.equal(fireAt(board, x2, y2).ok, false);
  assert.equal(fireAt(board, -1, 0).ok, false);
  assert.equal(fireAt(board, 1.5, 0).ok, false);
});

test('randomPlacement siempre genera flotas válidas', () => {
  for (let i = 0; i < 200; i++) assert.equal(validatePlacement(randomPlacement()).ok, true);
});

test('partida completa en una sala: turnos, vista privada y victoria', () => {
  const room = new Room('TEST01');
  const a = room.join('sock-a');
  const b = room.join('sock-b');
  assert.ok(a.ok && b.ok);
  assert.equal(room.join('sock-c').ok, false, 'la sala admite solo 2 jugadores');

  assert.ok(room.placeShips(0, fixedFleet()).ok);
  assert.equal(room.phase, 'placing');
  assert.ok(room.placeShips(1, fixedFleet()).ok);
  assert.equal(room.phase, 'battle');

  // El rival nunca ve los barcos del otro mientras se juega.
  assert.deepEqual(room.viewFor(0).enemy.revealed, []);

  const first = room.turn;
  const second = (1 - first) as 0 | 1;
  assert.equal(room.fire(second, 0, 0).ok, false, 'no se puede disparar fuera de turno');

  const targets = fixedFleet().flatMap(shipCells);
  let miss = 0;
  for (const [x, y] of targets) {
    assert.ok(room.fire(first, x, y).ok);
    if (room.phase === 'over') break;
    // el otro jugador dispara al agua (las columnas 5–9 están vacías en la flota fija)
    assert.ok(room.fire(second, 5 + (miss % 5), Math.floor(miss / 5)).ok);
    miss++;
  }
  assert.equal(room.phase, 'over');
  assert.equal(room.viewFor(first).winner, 'you');
  assert.equal(room.viewFor(second).winner, 'opponent');
  assert.equal(room.viewFor(second).enemy.revealed.length, FLEET.length);

  // Revancha: arranca quien perdió.
  room.requestRematch(0);
  assert.equal(room.phase, 'over');
  room.requestRematch(1);
  assert.equal(room.phase, 'placing');
  room.placeShips(0, fixedFleet());
  room.placeShips(1, fixedFleet());
  assert.equal(room.turn, second);
});

test('reconexión con token recupera el mismo lugar', () => {
  const room = new Room('TEST02');
  const a = room.join('sock-a');
  assert.ok(a.ok);
  room.disconnect('sock-a');
  const again = room.join('sock-a2', a.token);
  assert.ok(again.ok);
  assert.equal(again.seat, a.seat);
  assert.equal(room.players[a.seat]!.socketId, 'sock-a2');
});

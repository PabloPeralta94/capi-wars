# Capibaras Piratas 🏴‍☠️

Batalla naval online para 2 jugadores, en tiempo real, con capibaras piratas.
Creás una partida, le mandás el link a un amigo y juegan. Sin cuentas ni registro.

**Stack:** Node.js · TypeScript · Express · Socket.IO · HTML/CSS/JS sin frameworks.

## Cómo correrlo

```bash
npm install
npm run dev        # http://localhost:3000
```

Para producción:

```bash
npm run build
npm start          # usa la variable PORT si existe
```

## Tests

```bash
npm test                  # tests unitarios de la lógica del juego y las salas
node test/e2e.mjs         # partida completa contra un servidor corriendo (npm run dev)
```

## Decisiones de diseño

- **Servidor autoritativo:** toda la lógica (ubicación válida, turnos, impactos, victoria) corre en el servidor.
  Cada jugador recibe solo *su* vista: los barcos del rival no viajan al cliente hasta que termina la partida,
  así que no se puede hacer trampa mirando el tráfico de red.
- **Lógica pura separada** (`src/game.ts`) de las salas (`src/rooms.ts`) y del transporte (`src/index.ts`): se testea sin sockets.
- **Reconexión:** al entrar a una sala el servidor entrega un token que el navegador guarda por pestaña;
  si se corta la conexión o se recarga la página, el jugador recupera su lugar y la partida sigue.
- **Datos del cliente no confiables:** todo lo que llega por socket se valida (tipos, límites del tablero, turnos,
  disparos repetidos) y el tamaño de los mensajes está acotado.
- **Limpieza automática** de salas abandonadas (10 min sin jugadores) o con más de 24 h.

## Estructura

```
src/
  game.ts     reglas del juego (puras)
  rooms.ts    salas, turnos, revancha, vista por jugador
  index.ts    servidor HTTP + Socket.IO
public/       cliente (index.html, style.css, client.js)
test/         tests unitarios y e2e
```

## Ideas para seguir

- Deploy (Render / Railway / Fly.io) con un dominio propio.
- Sonidos y animaciones de disparo.
- Modo contra la computadora.
- Chat de emojis entre jugadores.

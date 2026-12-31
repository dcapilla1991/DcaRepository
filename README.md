# Remigio

Juego de cartas Remigio (rummy español) para el navegador, contra uno, dos o tres rivales automáticos.
HTML, CSS y JavaScript sin dependencias ni compilación.

## Jugar

Abre `index.html` en el navegador, o sirve la carpeta con `npm start` y entra en <http://localhost:8080>.
La partida, las preferencias y las estadísticas se guardan solas en el navegador.

En el menú se eligen la velocidad de los rivales y el sonido, y se consultan las reglas y las estadísticas.
El botón «Jugadas» muestra lo que ha hecho cada jugador en la ronda.

## Reglas

- Dos barajas francesas y cuatro comodines; diez cartas por jugador.
- En cada turno: robar (mazo o descarte), bajar o añadir combinaciones si se quiere, y descartar.
- Tríos de 3 o 4 cartas de distinto palo; escaleras de 3 o más del mismo palo. Un comodín por combinación.
- Quien tiene la carta que representa un comodín de la mesa puede cambiarla por él.
- Figuras 10, as 11, comodín 25. Cerrar en un solo turno, sin haber bajado antes, es remigio y dobla los puntos de los demás.
- Al llegar alguien al límite (100, 200 o 300), gana quien tenga menos puntos.

Se pueden elegir rivales, nivel, puntos mínimos para abrir (libre, 30 o 51) y límite.

## Código

| Archivo | Contenido |
| --- | --- |
| `js/engine.js` | Reglas y estado, sin DOM |
| `js/ai.js` | Rival automático; solo usa su mano y lo visible en la mesa |
| `js/ui.js` | Interfaz |
| `tests/` | Pruebas del motor y partidas completas simuladas (`npm test`) |

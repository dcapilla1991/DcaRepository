# Remigio

Juego de cartas Remigio (rummy español) para el navegador: contra uno, dos o tres rivales automáticos,
o entre dos, tres o cuatro personas, cada una en su móvil. HTML, CSS y JavaScript sin dependencias ni compilación.

## Jugar

Abre `index.html` en el navegador, o arranca el servidor con `npm start` (Node 18 o posterior) y entra en <http://localhost:8080>.
La partida, las preferencias y las estadísticas se guardan solas en el navegador.

En el menú se eligen la velocidad de los rivales y el sonido, y se consultan las reglas y las estadísticas.
El botón «Jugadas» muestra lo que ha hecho cada jugador en la ronda.

## Varias personas, cada una en su móvil

Hace falta el servidor incluido (`server.js`). Una persona pulsa «Nueva» → «Jugar con otras personas» → «Crear partida»
y envía el enlace o el código de cinco letras; los demás entran y, cuando están todos,
quien la creó pulsa «Empezar». Se pueden añadir uno o dos rivales automáticos; caben cuatro jugadores en total.

**En la misma wifi.** En un ordenador, ejecuta `npm start` y abre en los móviles la dirección que muestra
(`http://192.168.x.x:8080`). Si no carga, permite Node en el cortafuegos; algunas wifis de invitados aíslan los equipos.

**A distancia.** Sube el repositorio a un servicio que ejecute Node, como un «web service»:

- Compilación: ninguna. Arranque: `npm start`. El puerto se toma de la variable `PORT`.
- Una sola instancia: las partidas están en memoria y se pierden si el servidor se reinicia o se suspende.
- Con HTTPS, que suelen dar estos servicios.

Cualquiera que tenga la dirección puede crear partidas; para entrar en una hace falta su código. No hay cuentas ni base de datos.
El servidor valida las jugadas y no envía a nadie las cartas ajenas. Si alguien pierde la conexión o recarga, vuelve a su sitio.

## Reglas

- Dos barajas francesas y cuatro comodines; diez cartas por jugador.
- En cada turno: robar (mazo o descarte), bajar o añadir combinaciones si se quiere, y descartar.
- Tríos de 3 o 4 cartas de distinto palo; escaleras de 3 o más del mismo palo. Un comodín por combinación.
- Quien tiene la carta que representa un comodín de la mesa puede cambiarla por él.
- Figuras 10, as 11, comodín 25. Cerrar en un solo turno, sin haber bajado antes, es remigio y dobla los puntos de los demás.
- Al llegar alguien al límite (100, 200 o 300), gana quien tenga menos puntos.

Se pueden elegir rivales, nivel, puntos mínimos para abrir (libre, 30 o 51) y límite.
En fácil (el nivel inicial) los rivales se despistan la mitad de las veces; en difícil bajan siempre que pueden.

## Código

| Archivo | Contenido |
| --- | --- |
| `js/engine.js` | Reglas y estado, sin DOM |
| `js/ai.js` | Rival automático; solo usa su mano y lo visible en la mesa |
| `js/ui.js` | Interfaz |
| `server.js` | Web y partidas entre varios móviles (HTTP y Server-Sent Events) |
| `tests/` | Pruebas del motor y del servidor, con partidas completas simuladas (`npm test`) |

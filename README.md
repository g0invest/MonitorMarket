# MonitorMarket By G0Invest

Plataforma de análisis técnico **local y gratuita** para Windows: cripto, forex, acciones, índices y materias primas con gráficos en tiempo real, indicadores (con motor de Pine Script propio), dibujos estilo TradingView, alertas, agenda económica, repetición de velas y cuenta demo. En **español o inglés**. Todo corre en tu PC: tus datos, dibujos y claves no salen de tu computadora (salvo lo que tú le preguntes al asistente de IA, si lo activas).

> **Descárgala solo desde los perfiles oficiales: [@G0Invest en X](https://x.com/G0Invest) y [g0invest en GitHub](https://github.com/g0invest).** Comprueba el SHA-256 antes de abrirla (ver [SEGURIDAD.md](SEGURIDAD.md)).

## Cómo usarla
**Un solo archivo:** descarga `MonitorMarket-G0Invest-vX.Y.Z.exe`, ponlo en la carpeta que quieras y haz **doble clic**. No se instala nada y no necesitas Edge, Chrome ni Node.js: la app trae su propia ventana.
- Tus datos (dibujos, listas, ajustes, alertas) se guardan junto al ejecutable, en la carpeta `MonitorMarket-datos`; no se escribe nada en otras carpetas del sistema. Para llevarte la app a otro PC copia las dos cosas (las claves de API, cifradas con tu usuario de Windows, se vuelven a introducir allí).
- **Al cerrar la ventana, la app se cierra por completo**: no queda nada abierto en segundo plano. Las alertas funcionan mientras la app está abierta.
- Si ya está abierta, otro doble clic solo trae la ventana al frente.
- Si el puerto 7420 está ocupado por otro programa, usa automáticamente otro libre.
- **Windows SmartScreen:** la primera vez puede mostrar «Windows protegió su PC», porque la app no tiene un certificado comercial de pago. Pulsa **Más información → Ejecutar de todas formas** (solo si el SHA-256 coincide con el publicado).
- Requisitos: Windows 10 u 11 de 64 bits.

**Desde el código** (cualquier sistema, con [Node.js](https://nodejs.org) 22.13 o superior):
```
npm install
npm run app      (ventana de escritorio)
npm start        (solo el servidor: abre http://localhost:7420 en tu navegador)
```

## Qué trae
- **Mercados**: perpetuos de **Binance** y **Bybit**, más de 100 exchanges que puedes activar (OKX, Bitget, KuCoin, Kraken…, con sus instrumentos exactos) y **forex, acciones, índices, ETF y futuros de todo el mundo** (Yahoo Finance, búscalos por nombre o ticker). Datos públicos, sin cuenta.
- **Mi cuenta (solo lectura)**: conecta tu exchange con una clave de API para ver saldos, posiciones y órdenes. La app **no puede operar, cancelar ni retirar**; la clave se guarda cifrada con el sistema (Windows) en tu PC.
- **Smart Money Concepts de G0Invest**: estructura mayor e interna (BOS / CHoCH), order blocks, FVG, máximos y mínimos iguales, barridas de liquidez (incluido el máximo/mínimo del día anterior) y rango premium/descuento.
- Indicadores estándar (EMA, RSI, MACD, Bandas de Bollinger, VWAP…) y **tus propios scripts de Pine**.
- Dibujos: tendencia, rayos, canales, Fibonacci, rangos, **posiciones larga y corta** con riesgo/beneficio, plantillas y predeterminados por herramienta.
- **Alertas** de precio, de dibujo y de indicador (Windows, Telegram o webhook).
- **Asistente de IA (opcional)**: pregúntale por el gráfico que estás viendo (estructura, niveles, escenarios, agenda). Funciona con **tu propia clave** de Claude (Anthropic) o de otra IA compatible con OpenAI, incluso un modelo local en tu PC. Solo lee: no puede operar ni cambiar nada. Detalles en [SEGURIDAD.md](SEGURIDAD.md).
- Agenda económica, contexto macro (DXY, VIX, bonos…), cierre del día anterior y máximo/mínimo visibles, **repetición** de velas y **cuenta demo**.
- **Deshacer / rehacer** (Ctrl+Z / Ctrl+Y) de cualquier acción del gráfico: mover, zoom, escalas, dibujos y sus colores, activo, temporalidad e indicadores.
- Todo se guarda tal como lo dejas.

## Licencia
- La aplicación: [PolyForm Noncommercial 1.0.0](LICENSE). Uso, estudio y modificación **gratis y sin fines comerciales**. **Prohibido venderla** o cobrar por ella.
- El indicador Smart Money Concepts de G0Invest (`public/js/ind/estructura.js`): **todos los derechos reservados**, uso gratuito dentro de la app ([LICENSE-INDICADORES.md](LICENSE-INDICADORES.md)).
- Nombre y canales oficiales: [MARCA.md](MARCA.md). Software de terceros: [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).

Required Notice: Copyright (c) 2026 G0Invest — MonitorMarket By G0Invest

## Aviso
Herramienta de análisis con fines educativos. **No es asesoría financiera.** Operar con derivados implica riesgo de perder tu capital. Los datos provienen de terceros y pueden tener retrasos o errores. Se entrega «tal cual», sin garantías.

## ❤️ Apoya el proyecto
MonitorMarket es gratis. Tu apoyo es voluntario, pero sería de gran ayuda para mejorar.

**Solana (SOL)**
```
6uSWTzKc2jRGtGSEFAD2nVhwTx4pnLxxdwDVyHFbd8Yh
```

**BNB Smart Chain (BEP-20)**
```
0x9565A5C3Cb36A1CCfaEf7AE9283e7881F6079E13
```

> Comprueba que estas direcciones coinciden carácter por carácter con las de la app (Configuración → Acerca de). Si no coinciden, no envíes nada.

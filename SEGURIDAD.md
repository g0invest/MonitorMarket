# Seguridad

## 1. Verifica lo que descargas
Cada versión publica su **SHA-256** en los perfiles oficiales: **[@G0Invest en X](https://x.com/G0Invest)** y **[g0invest en GitHub](https://github.com/g0invest)**. Para comprobarlo, en PowerShell:
```
Get-FileHash .\MonitorMarket-G0Invest-vX.Y.Z.exe -Algorithm SHA256
```
El resultado debe ser **idéntico** al publicado. Si no coincide, **no lo abras**: el archivo fue modificado.

## 2. Donaciones
Las direcciones de donación están en **Configuración → Acerca de**. Antes de enviar, compáralas carácter por carácter con las publicadas en @G0Invest (X) o g0invest (GitHub). Si no coinciden, tu copia fue modificada por otra persona: **no envíes nada**, evalúa tomar precauciones (cambia las claves de API que hayas puesto en ella) y desinstala esa versión (borra el `.exe` y su carpeta `MonitorMarket-datos`).

## 3. Claves de API
MonitorMarket funciona **sin claves**. Si conectas tu exchange (Configuración → Mi cuenta) o añades otras (Servicios y APIs):
- créala de **solo lectura**, **sin permiso de retiro ni de trading**; esta versión **no tiene código para operar**: solo consulta saldos, posiciones y órdenes;
- si el exchange lo permite, limítala a tu IP;
- **todas** las claves (exchange, Telegram, FRED, EIA, CoinGecko, IA) se guardan **cifradas con el sistema** (Windows, DPAPI) en tu PC, en la carpeta `MonitorMarket-datos`: copiadas a otro PC o a otro usuario de Windows no se pueden abrir (allí se vuelven a introducir);
- nunca se envían a G0Invest ni a terceros, salvo al servicio al que pertenecen; la app solo muestra sus últimos 4 caracteres.

## 4. Asistente de IA (opcional)
- Está **apagado** hasta que pones tu propia clave en **Configuración → Servicios y APIs** (Claude de Anthropic, u otra IA compatible con OpenAI). El consumo lo cobra ese proveedor en tu cuenta.
- Cuando preguntas, la app envía **solo a ese proveedor**: tu pregunta, los datos del gráfico activo (activo, temporalidad, velas recientes, indicadores, niveles, tus dibujos de ese activo y la agenda de alto impacto) y, si tienes activado el botón «Captura», una imagen del gráfico. Nada pasa por G0Invest.
- Es **solo lectura**: no tiene herramientas, no puede operar, ni cambiar tus dibujos o ajustes, ni leer archivos de tu PC.
- Para otra IA, la dirección debe ser `https` (o `http` solo para un modelo que corre en tu propia PC).
- Sus respuestas son orientativas, pueden equivocarse y **no son asesoría financiera**.

## 5. Qué hace en la red y en tu PC
- El servidor escucha solo en tu propia PC (`127.0.0.1`), no en la red local, y **solo atiende a la propia ventana de la app**: rechaza peticiones de otras páginas web abiertas en tu navegador (protección contra CSRF y «DNS rebinding»).
- La ventana no puede usar cámara, micrófono ni ubicación (solo notificaciones de alertas y copiar al portapapeles) y abre los enlaces externos únicamente si son `https`, en tu navegador.
- Es **portátil y aislada**: datos, ajustes y perfil de la ventana viven en `MonitorMarket-datos`, junto al ejecutable; no escribe en `%APPDATA%` ni en el registro. Cada carpeta de datos queda marcada para esta edición y la app se niega a abrir una carpeta de otra edición.
- Solo se conecta a las fuentes de datos (exchanges, agenda, macro) y a los servicios que tú configures (Telegram, webhook, IA).
- No tiene telemetría, anuncios ni cuentas.

## 6. Reportar un problema
Escríbenos en [@G0Invest](https://x.com/G0Invest) o en [g0invest en GitHub](https://github.com/g0invest). No publiques tus claves ni tu carpeta `MonitorMarket-datos`.

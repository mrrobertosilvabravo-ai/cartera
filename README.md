# Mi cartera: panel y alertas

Panel instalable y alertas de Telegram para la cartera de XTB (QQQM 55 %, EIMI 25 %, SMH 20 %). Es la versión en Supabase del proyecto que funcionaba en Google Apps Script (2026-10-30f). Desde la versión 2026-12-10 el modelo cambió según lo que se midió en `laboratorio/` (ver "El modelo desde el 10 de diciembre").

**Qué cambió respecto de Apps Script**

| Antes (Apps Script) | Ahora |
|---|---|
| Panel en el link /exec, sin instalar, con error si hay varias cuentas de Google abiertas | Panel instalable en GitHub Pages, con inicio de sesión (como Kine Rutine) |
| Claves escritas en el código; había que volver a pegarlas en cada actualización | Claves guardadas como secretos en Supabase; el código no tiene ninguna |
| Pegar el código y publicar "Nueva versión" a mano | Commit y Sync en VS Code: GitHub prueba y publica solo |
| Sin pruebas | 38 pruebas del modelo y de las alertas y 73 de las reglas de acceso, antes de cada publicación |
| El panel y el script consultaban Twelve Data por separado | Supabase descarga una vez; el panel solo lee (abrirlo en varios dispositivos no gasta créditos) |
| Tope de 90 min diarios de los activadores de Google | Sin ese tope |
| Si algo fallaba, solo te enterabas porque dejaban de llegar avisos | Aviso por Telegram si una fuente falla 3 veces seguidas, y estado de cada fuente en el panel |
| Sin registro de lo que hiciste | Registro semanal: lo que dijo la alerta, lo que hiciste y qué pasó después |

Lo único que sigue en Google es el precio de EIMI en Londres: la fórmula GOOGLEFINANCE solo funciona dentro de una hoja de Google. Un script pequeño (`google/precio-eimi.gs`) lo envía a Supabase cada 5 minutos.

## Cómo funciona

```
Twelve Data ─┐                         ┌─> Telegram (alertas)
Forex Factory┤   Supabase              │
Fed y BLS ───┼─> función "cartera" ────┤
Hoja Google ─┘   (cada 5 y 15 min)     └─> base de datos ─> panel (GitHub Pages)
 (EIMI)                                                      instalable, con sesión
```

- **Cada 5 min** (`precios`): velas de 5 min y cotización de EE.UU. con Nueva York abierta, historial diario 1 vez al día (sin días repetidos; la primera vez completa la historia desde 1999 con los créditos que sobran), calendario de eventos y aviso de "buen momento" en semanas de adelantar.
- **Cada 30 min** (`senales`): crédito, amplitud, dólar, petróleo y Corea.
- **Cada 15 min** (`revisar`): decisión del lunes, caídas fuertes del día, eventos y sus resultados. 15 minutos después del cierre de Nueva York: resumen con los "Cambios de hoy" (recomendación, diagnóstico y cruces de medias).
- **Viernes** (`respaldo`): te manda por Telegram el registro semanal como archivo CSV (el plan gratuito de Supabase no hace copias de seguridad).

**Tu capital en XTB:** XTB cerró su API en marzo de 2025, así que no se puede leer la cuenta automáticamente. En el panel, **Tu capital en XTB → Actualizar desde XTB**, copias el total y el valor y beneficio de cada fondo (app de XTB: Inversión → Vista general). Desde ahí, el panel y los mensajes lo estiman con el precio de cada fondo y el dólar en pesos (los tres fondos cotizan en dólares; el dólar se descarga de Twelve Data cada 30 minutos con tus bolsas abiertas) y muestran tus pesos frente al objetivo, cómo repartir el próximo aporte sin vender y cuánto es en pesos una caída de 5%. Conviene actualizarlo cada vez que aportes.

El panel y las alertas usan el mismo modelo (`supabase/functions/_shared/modelo.js`) y la misma regla para combinar historial y precio en vivo (`series.js`), así que con los mismos datos dan la misma respuesta.

## Ponerlo en marcha (una vez, ~40 minutos)

No necesitas cuentas nuevas: usas las mismas de Supabase y GitHub que en Kine Rutine, tu bot de Telegram y tu clave de Twelve Data.

### 1. Proyecto en Supabase
1. En supabase.com → **New project**. Nombre: `cartera`. Región: **South America (São Paulo)**. Plan: **Free**. Si aparece **Enable Data API**, déjala activada.
2. Es tu segundo proyecto gratis (el otro es el de Kine). El plan gratuito permite dos activos.

### 2. Tablas, reglas y tu cuenta
1. **SQL Editor → New query**, pega `supabase/sql/01_esquema_y_reglas.sql` y presiona **Run**.
2. Autoriza tu correo (cámbialo):
   ```sql
   insert into public.autorizados (correo) values (lower('tu.correo@ejemplo.cl'));
   ```
3. **Authentication → Users → Add user → Create new user**: tu correo y una contraseña, con **Auto Confirm User** marcado.
4. Opcional: **Authentication → Sign In / Providers → Email**, desactiva **Allow new users to sign up**. La base de datos ya rechaza cualquier otro correo.

### 3. Tu clave de la cartera
Es la clave que usan pg_cron y tu hoja de Google para llamar a la función. En el SQL Editor:
```sql
select replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '') as clave;
```
Copia el resultado; la usarás en los pasos 4, 7 y 9.

### 4. Secretos de la función
**Edge Functions → Secrets** (o **Manage secrets**), agrega:

| Nombre | Valor |
|---|---|
| `CLAVE_CARTERA` | la clave del paso 3 |
| `TWELVE_KEY` | tu clave de Twelve Data |
| `TELEGRAM_TOKEN` | el token de tu bot |
| `TELEGRAM_CHAT_ID` | tu chat id |
| `PREFIJO_TELEGRAM` | `[Supabase]` (solo mientras comparas con Apps Script; después se borra) |

### 5. Datos del proyecto en el panel
**Project Settings → API Keys** (o el botón **Connect**): copia la **Project URL** y la **Publishable key** en `web/config.js`. Son públicas por diseño. Nunca pongas ahí la Secret key.

### 6. Repositorio en GitHub
1. Mueve `herramientas\publicar.yml` a la carpeta `.github\workflows\` (ya está creada; Claude no puede escribir ahí por seguridad). Borra la carpeta `_to_delete` si aparece.
2. Abre `C:\dev\cartera` en VS Code → **Source Control** → **Publish to GitHub** → elige **público** (GitHub Pages gratis lo exige; el repositorio no tiene claves ni datos tuyos).
3. En GitHub, el repositorio → **Settings → Pages → Source: GitHub Actions**.
4. **Settings → Secrets and variables → Actions → New repository secret**:
   - `SUPABASE_ACCESS_TOKEN`: créalo en supabase.com → tu cuenta → **Access Tokens** → **Generate new token**.
   - `SUPABASE_PROJECT_REF`: lo que va entre `https://` y `.supabase.co` en tu Project URL.
5. **Actions → Probar y publicar → Run workflow**. En unos 3 minutos quedan publicados el panel y la función. Si algo falla, el paso en rojo dice qué fue.

### 7. Revisiones automáticas
En el SQL Editor (con tus valores):
```sql
select vault.create_secret('https://TU-PROYECTO.supabase.co', 'cartera_url');
select vault.create_secret('LA-CLAVE-DEL-PASO-3', 'cartera_clave');
```
Después pega `supabase/sql/02_revisiones_programadas.sql` y presiona **Run**.

### 8. Primera carga y prueba
Las revisiones corren de lunes a viernes. Para cargar todo ahora:
```sql
select privado.llamar_cartera('precios');
```
Espera un minuto y repítelo (el historial baja en dos partes por el límite de Twelve Data). Revisa que estén los 10 símbolos:
```sql
select simbolo, dia, cardinality(d) as dias, d[cardinality(d)] as ultima_fecha, c[cardinality(c)] as ultimo_cierre
from public.historial order by simbolo;
```
(El **Table Editor** no puede mostrar la tabla `historial`: falla con `array_length(integer, integer)` por un error del propio editor con columnas llamadas `d`. Los datos están bien; usa la consulta.) Luego:
```sql
select privado.llamar_cartera('probar');
```
Debe llegarte a Telegram "[Supabase] Prueba de alertas: todo funciona." con el resumen.

### 9. Precio de EIMI (tu hoja de Google)
Sigue las instrucciones al inicio de `google/precio-eimi.gs`: se agrega como archivo nuevo en tu proyecto de Apps Script actual, con dos propiedades del script (`CARTERA_URL` y `CLAVE_CARTERA`). Usa tu misma hoja de precios.

### 9b. Tu capital (script 3)
En **SQL Editor** → **New query**, pega `supabase/sql/03_mi_capital.sql` y presiona **Run**. Crea la tabla donde se guardan las copias de tu capital; solo tu cuenta la ve.

### 10. Abrir e instalar
Abre `https://mrrobertosilvabravo-ai.github.io/NOMBRE-DEL-REPOSITORIO/` y entra con tu correo y contraseña.
- **Chrome y Edge** (Android y computador): botón **Instalar**.
- **iPhone**: botón **Cómo instalar** (Safari → Compartir → Agregar a inicio). La app instalada guarda su sesión aparte de Safari: entra de nuevo desde el ícono.

## El modelo desde el 10 de diciembre

Lo que se midió en `laboratorio/RESULTADOS.md` con tu historial real, y cómo cambió el modelo:

| Antes | Ahora | Por qué |
|---|---|---|
| "Sube en 1 semana / 1 mes" con la señal técnica (días parecidos + crédito, amplitud, chips y mes) | El **promedio histórico**, salvo que la señal supere al promedio con 90 % de confianza en la prueba fuera de muestra | La señal fue menos precisa que el promedio en la cartera, QQQ y SMH. El panel sigue mostrando la señal y su precisión en "Cómo se calculó" |
| Riesgo de caída con volatilidad, media de 200 días y crédito | Solo la **volatilidad de las últimas 20 sesiones** (modelo logístico, se reentrena cada 21 días con lo ya conocido) | Fue el más preciso y el más estable en los tres; la tendencia y el crédito no aportaban y el crédito sin dato del día hacía saltar el riesgo (24 % ↔ 38 %) |
| "Riesgo alto: aporte mínimo" | **"Riesgo alto: mantén tu aporte"** | En tu historial, las semanas de riesgo alto fueron seguidas de mejores retornos a 12 meses, y reducir el aporte rindió menos que el aporte fijo |
| Mediana de volatilidad de toda la historia | La conocida hasta cada día | La anterior miraba el futuro y hacía optimista la calibración |
| EEM con días repetidos (2013–2021) y la cartera desde 2012 | Sin repetidos y con historia desde 1999 (EEM desde 2003) | Para incluir 2000–2002 y 2008 en las pruebas |
| La recomendación, las probabilidades y el diagnóstico se recalculaban con cada precio en vivo (cada 5 min en el panel) | **Solo con precios de cierre**: el precio de hoy cuenta desde las 16:15 de Nueva York. Durante el día no cambian | Un movimiento pequeño cerca de un umbral daba vuelta la indicación |
| Riesgo alto si está 10 pts sobre lo normal | **Con margen**: entra a +10 pts y sale solo bajo +7; entre ambos se mantiene el estado y se muestra "En el margen" | Con tus datos, los cambios de estado bajan de 2,9 a 1,4 al año |
| "¿Cuándo comprar hoy?" (velas de 5 min) siempre visible y cambiando con cada vela | Solo en semanas de adelantar, y un estado nuevo debe durar 15 minutos | Las medias de 5 min se cruzan muchas veces al día |

Además: un cambio de recomendación, el diagnóstico y los cruces de medias se informan una vez, en el resumen del cierre; "Caída fuerte hoy" solo usa precios del mismo día (antes, el lunes temprano avisaba la caída del viernes); el IPC ya no muestra "NaN" cuando el BLS no publicó un mes.

## Comparación con Apps Script (1 a 2 semanas)

Durante la comparación funcionan los dos sistemas. Los mensajes nuevos empiezan con **[Supabase]**. Compara:
- la decisión del lunes y los cambios de recomendación durante la semana;
- los avisos de caída fuerte, de cruce de medias y de buen momento para el tramo extra;
- los resultados de la Fed, del IPC y del empleo.

Pueden diferir en décimas porque cada sistema toma el precio en un minuto distinto. Una decisión distinta con los mismos precios sería un error: avísame.

### Publicar el cambio del 10 de diciembre
El modelo nuevo hace que los dos sistemas digan cosas distintas a propósito, así que se publica al apagar Apps Script, no antes:
1. Miércoles 9: compara el resultado de la Fed de los dos sistemas (es lo último que faltaba comparar).
2. Jueves 10: apaga Apps Script (pasos de abajo).
3. En VS Code: **Commit** → **Sync Changes**. Espera el visto verde en **Actions**.
4. En Supabase: `select privado.llamar_cartera('probar');` → debe llegar el mensaje de prueba con "(promedio histórico)" en 1 semana y 1 mes.
5. Esa misma tarde, con Nueva York cerrada, la función completa la historia hacia atrás (unos 10 a 20 créditos, una sola vez). Al día siguiente revisa con la consulta del paso 8 que los símbolos partan en 1999 (EEM en 2003, BNO en 2010).
6. Exporta de nuevo `laboratorio/datos.csv` y repite el laboratorio con la historia larga (ver "Pendiente").

### Apagar Apps Script cuando todo coincida
1. En el script antiguo, ejecuta `detener` (borra todos los activadores, también el de EIMI).
2. Borra los archivos del script antiguo (`Código.gs` y `panel`). Deja `precio-eimi`.
3. Ejecuta `sbConfigurar` para volver a activar el envío de EIMI.
4. **Implementar → Administrar implementaciones** → archiva la aplicación web.
5. En Supabase, borra el secreto `PREFIJO_TELEGRAM`.
6. Recomendado: genera un token nuevo del bot (BotFather → `/revoke`) y una clave nueva de Twelve Data, y actualízalos en los secretos de Supabase. Los actuales estuvieron escritos en el código antiguo.

## Día a día

No hay que hacer nada. Los pesos, el retorno esperado, la hora del aviso y los umbrales se cambian en el panel (**Configuración**); las alertas los usan desde la siguiente revisión. Marca en **Tu registro semanal** qué hiciste cada semana.

Para cambiar código: edita en VS Code → **Commit** → **Sync Changes**. GitHub corre las pruebas y, si pasan, publica el panel y la función (pestaña **Actions**).

Para probar en el computador: `npm test` (pruebas) y `npm run panel` (panel en http://localhost:8080).

## Solución de problemas

| Problema | Causa probable | Qué hacer |
|---|---|---|
| El panel dice "Falta configurar el panel" | `web/config.js` sin datos | Paso 5 y Commit y Sync |
| "Tu cuenta no tiene acceso a los datos" | Tu correo no está en `autorizados` | Paso 2.2 |
| No llegan alertas | Revisiones sin programar o secretos mal copiados | `select * from cron.job_run_details order by start_time desc limit 20;` y **Edge Functions → cartera → Logs**; luego `select privado.llamar_cartera('probar');` |
| Una fuente aparece en rojo en el panel | Esa fuente falló 3 veces seguidas | El mensaje de error está en el chip (pasa el mouse) y te llegó por Telegram |
| EIMI sin precio | La hoja no envía o Londres cerrada | En Apps Script ejecuta `sbProbar` y mira la respuesta |
| La pestaña Actions muestra un error | Falló una prueba o falta un secreto | Abre el paso en rojo; no se publicó nada |
| Proyecto pausado | Una semana sin actividad (no debería pasar: escribe cada 5 min) | Supabase → **Restore project** |

## Límites del plan gratuito
- Supabase: 2 proyectos activos, 500 MB de base de datos (esto usa menos de 5 MB), 5 GB de transferencia al mes, sin copias de seguridad (por eso el respaldo del viernes).
- Twelve Data: 800 créditos al día y 8 por minuto. El sistema usa unos 445 al día en total (25 son del dólar), sin importar cuántos dispositivos abran el panel (y una sola vez, unos 10 a 20 más para completar la historia desde 1999).
- Las funciones de Supabase tienen 2 segundos de procesador por llamada; cada revisión usa ~80 ms (~170 ms con la historia desde 1999).

## Pendiente
- **Repetir el laboratorio con la historia desde 1999** (exportar de nuevo `datos.csv` unos días después de publicar). Sobre todo la sección 4 ("¿conviene aportar más con riesgo alto?"): el período medido no incluye 2000–2002 ni, para la cartera, 2008. Hasta entonces la regla es mantener el aporte, no aumentarlo.
- `actions/deploy-pages@v4` usa Node.js 20, que GitHub marcó como obsoleto (igual que en Kine Rutine). Cambiarlo cuando salga una versión nueva.

## Estructura

```
supabase/
  sql/01_esquema_y_reglas.sql        tablas, validaciones y reglas de acceso
  sql/02_revisiones_programadas.sql  pg_cron: cada 5, 15 y 30 min
  sql/03_mi_capital.sql              tu capital en XTB (copias desde la app)
  functions/cartera/index.ts         la función (recibe las llamadas)
  functions/_shared/
    modelo.js       modelo de probabilidad (lo comparten panel, función y pruebas)
    series.js       historial + precio en vivo
    ajustes.js      ajustes por defecto y validación
    capital.js      tu capital: estimación con precios y reparto del aporte
    cartera.js      lógica de las alertas (antes Código.gs)
    horario.js      horas de cada bolsa con cambios de horario
    datos-supabase.js  lectura y escritura en la base de datos
web/                panel: index.html, app.js, config.js, manifest, sw.js, íconos
google/precio-eimi.gs   envío del precio de Londres desde tu hoja
pruebas/            pruebas (npm test) y reglas de acceso (pruebas/reglas)
herramientas/       preparar y mostrar el panel en el computador
.github/workflows/publicar.yml   prueba y publica con cada cambio
```

## Avance

### 10 de diciembre de 2026, tarde: tu capital en XTB
- Script 3 (`03_mi_capital.sql`): tabla `capital`. Tu cuenta agrega copias y las lee; nadie las cambia ni las borra desde el panel (para corregir, se agrega otra). 19 pruebas nuevas de reglas de acceso (92 en total).
- Panel: sección **Tu capital en XTB** con total estimado, beneficio, peso de cada fondo frente al objetivo, efectivo y reparto del próximo aporte; en la tarjeta de riesgo, cuánto es una caída de 5% en pesos.
- Telegram: el resumen agrega tu capital, tus pesos y a qué fondo va primero el próximo aporte.
- El dólar se actualiza solo: Twelve Data (USD/CLP) cada 30 minutos con alguna de tus bolsas abierta y una vez tras el cierre de Nueva York, ~25 créditos al día. Cada copia guarda el dólar de ese momento; el capital estimado se mueve con el precio de cada fondo y con el dólar.
- Con lo que mostraba XTB a las 17:14: 127.065 CLP, beneficio −7.335 (−5,46%); SMH 2,1 puntos bajo su objetivo; con tu efectivo (1.785 CLP), el reparto es 1.713 a SMH y 72 a QQQM.

### 10 de diciembre de 2026 (mismo cambio, sin publicar todavía)
- Sin cambios bruscos: recomendación, probabilidades, riesgo y diagnóstico solo con precios de cierre (panel y alertas); el resumen del cierre llega a las 18:16 (hora de Chile en diciembre), después de la última vela.
- Riesgo alto con margen (+10 / +7) y aviso "En el margen" en el panel y en el resumen de Telegram. Con tus datos al 4 de diciembre: riesgo alto desde el 5 de noviembre, fuera del margen (45 % frente a 24 % normal).
- "¿Cuándo comprar hoy?" solo en semanas de adelantar, con estados que deben durar 15 minutos.
- 41 pruebas de modelo y alertas.

### 7 de diciembre de 2026 (para publicar el jueves 10)
- Modelo 2026-12-10 (ver "El modelo desde el 10 de diciembre"). Con tus datos al 4 de diciembre: la señal de dirección no pasa la compuerta (confianza 6 % a 1 mes) y el riesgo sí (97 %); con la volatilidad en el percentil 98, la decisión sería "Riesgo alto: mantén tu aporte".
- Alertas: recomendación confirmada en dos revisiones, "Cambios de hoy" al cierre, caída fuerte solo con precios del día, IPC/empleo leídos por mes, historial sin repetidos y con historia antigua.
- Resuelto el pendiente de la mediana de volatilidad: la prueba `probabilidad de subida: no usa datos del futuro` ya pasa.
- 38 pruebas de modelo y alertas, 73 de reglas de acceso, `deno check` de la función y el panel probado contra un Supabase simulado.

### 5 de diciembre de 2026
- Migración de Apps Script a Supabase escrita y probada, sin publicar todavía.
- Modelo separado en un archivo compartido. Da exactamente lo mismo que el original en tres series de prueba; el cálculo de riesgo pasó de ~200 ms a ~10 ms con el mismo resultado.
- Hallazgo: la mediana de volatilidad mira el futuro (resuelto el 7 de diciembre).
- 26 pruebas de modelo y alertas (decisión del lunes, caída fuerte, Fed, IPC, señal de vida, precio de Londres, cambios de horario, ajustes) y 73 pruebas de reglas de acceso en PostgreSQL 16.
- Panel probado en Chrome de escritorio y en tamaño de iPhone contra un Supabase simulado: inicio de sesión, decisión igual a la de las alertas, registro semanal, ajustes, instalación y modo sin conexión.
- Falta: pasos 1 a 10 de "Ponerlo en marcha" y la comparación con Apps Script.

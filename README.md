# Mi cartera: panel y alertas

Panel instalable y alertas de Telegram para la cartera de XTB (QQQM 55 %, EIMI 25 %, SMH 20 %). Es la versión en Supabase del proyecto que funcionaba en Google Apps Script (2026-10-30f), con el mismo modelo y los mismos avisos.

**Qué cambió respecto de Apps Script**

| Antes (Apps Script) | Ahora |
|---|---|
| Panel en el link /exec, sin instalar, con error si hay varias cuentas de Google abiertas | Panel instalable en GitHub Pages, con inicio de sesión (como Kine Rutine) |
| Claves escritas en el código; había que volver a pegarlas en cada actualización | Claves guardadas como secretos en Supabase; el código no tiene ninguna |
| Pegar el código y publicar "Nueva versión" a mano | Commit y Sync en VS Code: GitHub prueba y publica solo |
| Sin pruebas | 26 pruebas del modelo y de las alertas y 73 de las reglas de acceso, antes de cada publicación |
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

- **Cada 5 min** (`precios`): velas de 5 min y cotización de EE.UU. con Nueva York abierta, historial diario 1 vez al día, calendario de eventos y aviso de "buen momento" en semanas de adelantar.
- **Cada 30 min** (`senales`): crédito, amplitud, dólar, petróleo y Corea.
- **Cada 15 min** (`revisar`): decisión del lunes, cambios de recomendación, cruces de medias, caídas fuertes, eventos y sus resultados, resumen al cierre.
- **Viernes** (`respaldo`): te manda por Telegram el registro semanal como archivo CSV (el plan gratuito de Supabase no hace copias de seguridad).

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
Espera un minuto y repítelo (el historial baja en dos partes por el límite de Twelve Data). En **Table Editor → historial** deben quedar 10 filas. Luego:
```sql
select privado.llamar_cartera('probar');
```
Debe llegarte a Telegram "[Supabase] Prueba de alertas: todo funciona." con el resumen.

### 9. Precio de EIMI (tu hoja de Google)
Sigue las instrucciones al inicio de `google/precio-eimi.gs`: se agrega como archivo nuevo en tu proyecto de Apps Script actual, con dos propiedades del script (`CARTERA_URL` y `CLAVE_CARTERA`). Usa tu misma hoja de precios.

### 10. Abrir e instalar
Abre `https://mrrobertosilvabravo-ai.github.io/NOMBRE-DEL-REPOSITORIO/` y entra con tu correo y contraseña.
- **Chrome y Edge** (Android y computador): botón **Instalar**.
- **iPhone**: botón **Cómo instalar** (Safari → Compartir → Agregar a inicio). La app instalada guarda su sesión aparte de Safari: entra de nuevo desde el ícono.

## Comparación con Apps Script (1 a 2 semanas)

Durante la comparación funcionan los dos sistemas. Los mensajes nuevos empiezan con **[Supabase]**. Compara:
- la decisión del lunes y los cambios de recomendación durante la semana;
- los avisos de caída fuerte, de cruce de medias y de buen momento para el tramo extra;
- los resultados de la Fed, del IPC y del empleo.

Pueden diferir en décimas porque cada sistema toma el precio en un minuto distinto. Una decisión distinta con los mismos precios sería un error: avísame.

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
- Twelve Data: 800 créditos al día y 8 por minuto. El sistema usa unos 420 al día en total, sin importar cuántos dispositivos abran el panel.
- Las funciones de Supabase tienen 2 segundos de procesador por llamada; cada revisión usa ~60 ms.

## Pendiente después de la comparación
- **Corregir la mediana de volatilidad del modelo.** Para decir si la volatilidad está "alta" o "baja", la probabilidad de subida usa la mediana de toda la historia, incluidos días posteriores a cada fecha que se prueba. Eso hace un poco optimista la "calibración honesta". La prueba `probabilidad de subida: no usa datos del futuro` está marcada como pendiente (TODO) y pasará cuando se corrija. Se deja para después de la comparación, para poder comparar decisión por decisión con Apps Script.
- `actions/deploy-pages@v4` usa Node.js 20, que GitHub marcó como obsoleto (igual que en Kine Rutine). Cambiarlo cuando salga una versión nueva.

## Estructura

```
supabase/
  sql/01_esquema_y_reglas.sql        tablas, validaciones y reglas de acceso
  sql/02_revisiones_programadas.sql  pg_cron: cada 5, 15 y 30 min
  functions/cartera/index.ts         la función (recibe las llamadas)
  functions/_shared/
    modelo.js       modelo de probabilidad (lo comparten panel, función y pruebas)
    series.js       historial + precio en vivo
    ajustes.js      ajustes por defecto y validación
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

### 5 de diciembre de 2026
- Migración de Apps Script a Supabase escrita y probada, sin publicar todavía.
- Modelo separado en un archivo compartido. Da exactamente lo mismo que el original en tres series de prueba; el cálculo de riesgo pasó de ~200 ms a ~10 ms con el mismo resultado.
- Hallazgo: la mediana de volatilidad mira el futuro (ver "Pendiente").
- 26 pruebas de modelo y alertas (decisión del lunes, caída fuerte, Fed, IPC, señal de vida, precio de Londres, cambios de horario, ajustes) y 73 pruebas de reglas de acceso en PostgreSQL 16.
- Panel probado en Chrome de escritorio y en tamaño de iPhone contra un Supabase simulado: inicio de sesión, decisión igual a la de las alertas, registro semanal, ajustes, instalación y modo sin conexión.
- Falta: pasos 1 a 10 de "Ponerlo en marcha" y la comparación con Apps Script.

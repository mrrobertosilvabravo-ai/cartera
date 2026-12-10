# Laboratorio: ¿qué tan preciso es el modelo y qué lo mejora?

Prueba del 5 de diciembre de 2026 con el historial real de Supabase (Twelve Data, hasta el 4 de diciembre de 2026).

**Cómo se mide.** Cada fecha se calcula solo con lo que se sabía ese día. La precisión es el *Brier skill* frente a usar siempre la frecuencia histórica: positivo = mejor que el promedio, negativo = peor. El intervalo (IC90) sale de un bootstrap por bloques de 63 días, porque los días seguidos comparten futuro. Se probó en la cartera (2015–2026, por el problema de EEM) y en QQQ y SMH solos (2009–2026), para no elegir algo que funciona por casualidad en una sola serie.

Para repetirlo: exporta el historial a `laboratorio/datos.csv` (consulta en el README) y corre `node laboratorio/variantes.mjs`, `node laboratorio/riesgo.mjs` y `node laboratorio/economico.mjs`. `validar.mjs` comprueba que el laboratorio reproduce exactamente el modelo del panel.

## 1. Datos
- Twelve Data entrega **EEM con cada día repetido** entre 2013-03-11 y 2021-11-05 (1.494 días). Por eso EEM solo llega a 2012-12-27 y la serie de la cartera parte ahí: pierde 2008–2012. Los indicadores propios de EEM tratan cada día repetido como dos.
- Arreglo: quitar repetidos al guardar y pedir la historia anterior en una segunda consulta (y, de paso, llegar a 1999–2003).

## 2. Probabilidad de subida (1 semana, 1 mes, 3 meses)

| Serie y plazo | Modelo actual | Mejor variante | ¿Supera al promedio? |
|---|---|---|---|
| Cartera, 1 mes | −3,0 % [−5,7; −0,4] | estado técnico con más encogimiento: −0,2 % | No |
| Cartera, 3 meses | −2,2 % [−6,7; 2,4] | sin mirar el futuro: −1,4 % | No |
| QQQ, 1 mes | −3,4 % [−4,8; −2,1] | caída desde el máximo: −0,3 % | No |
| QQQ, 3 meses | −3,8 % [−7,7; −0,3] | tendencia 200 d + 12 meses: −0,6 % | No |
| SMH, 3 meses | −6,6 % [−9,7; −3,6] | caída desde el máximo: −0,7 % | No |

- El modelo actual es **peor que la frecuencia histórica** en todos los plazos y series. Las variantes más simples y más encogidas se acercan a cero, pero ninguna lo supera con confianza. Los modelos logísticos con muchas señales empeoran (se ajustan al ruido).
- Corregir la mediana que mira el futuro cambia poco (±0,5 pts).
- Conclusión: con estas señales, la dirección a 1–3 meses no es predecible. La estimación más precisa es la frecuencia histórica de cada plazo.

## 3. Riesgo de caída

| Serie y caso | Modelo actual | Solo nivel de volatilidad (logístico) | Mejora |
|---|---|---|---|
| Cartera, ≥5 % en 1 mes | 0,1 % [−3,2; 3,6] | **2,4 % [0,3; 4,6]** | +2,3 |
| Cartera, ≥3 % en 1 semana | 2,1 % [0,3; 3,9] | **3,2 % [1,2; 4,9]** | +1,1 |
| QQQ, ≥5 % en 1 mes | 0,9 % [−1,9; 3,9] | **4,3 % [1,1; 7,7]** | +3,4 [0,9; 6,0] |
| SMH, ≥5 % en 1 mes | −0,3 % [−2,6; 2,2] | **3,5 % [0,7; 6,3]** | +3,8 [0,7; 6,8] |
| ≥10 % en 3 meses | entre −1,1 % y 2,7 % | entre 0,5 % y 2,3 % | sin diferencia clara |

- El riesgo de caída **sí es predecible a 1 semana y 1 mes**, y el modelo más simple (solo la volatilidad de las últimas 20 sesiones) es el más preciso y el más estable en las tres series. La volatilidad comparada con el último año y el crédito agregan ruido.
- A 3 meses ya no hay señal clara.

## 4. ¿Sirve para decidir el aporte?

| | Cartera | QQQ | SMH |
|---|---|---|---|
| Rentabilidad a 12 meses tras semanas de riesgo alto, menos el resto | +11,3 pts [3,5; 21,3] | +8,3 pts [1,5; 15,4] | +18,8 pts [7,9; 30,4] |
| Aportar la mitad con riesgo alto (regla actual) vs aporte fijo | −0,15 % | −0,19 % | −0,15 % |
| Guardar 25 % y usarlo con riesgo alto vs aporte fijo | −1,6 % | −3,2 % | −7,4 % |

- Las semanas de **riesgo alto fueron, en este período, las mejores para comprar a 12 meses**. Reducir el aporte en esas semanas resta un poco; guardar plata para esperarlas resta más, porque la plata quieta pierde el alza.
- Para un aporte semanal de largo plazo, lo más rentable en estos 11–17 años fue **aportar lo mismo todas las semanas**. El riesgo alto es información (vendrán movimientos bruscos), no motivo para aportar menos.
- Advertencia: el período no incluye una caída larga como 2000–2002 ni (para la cartera) 2008. Con más historia hay que repetir la sección 4 antes de recomendar comprar *más* con riesgo alto.

## Recomendación
1. Arreglar los datos: EEM sin repetidos y más historia hacia atrás.
2. Probabilidad de subida: mostrar la frecuencia histórica del plazo con su rango, y decir que ninguna señal la supera. Quitar "adelantar" y "semana débil" mientras ninguna señal pase la prueba con confianza.
3. Riesgo de caída: reemplazar el modelo por el de nivel de volatilidad.
4. Decisión semanal: con riesgo alto, recomendar mantener el aporte (no reducirlo) y avisar que vendrán movimientos bruscos.
5. Exigir confianza: una señal entra a la decisión solo si su precisión es positiva con al menos 90 % de probabilidad (bootstrap por bloques), no solo "mayor que cero".

## Aplicado (versión 2026-12-10)
Los puntos 1 a 5 están en `supabase/functions/_shared/modelo.js` y `cartera.js`. "Adelantar" y "semana débil" siguen en el código, pero solo aparecen si la señal de dirección pasa la compuerta del punto 5 (con tus datos al 4 de diciembre no pasa: confianza 48 % a 1 semana y 6 % a 1 mes). El riesgo por volatilidad sí pasa (97 % a 1 mes, 99 % a 1 semana).

`node laboratorio/modelo-nuevo.mjs` muestra el modelo nuevo con tus datos, junto al anterior. Los demás scripts de esta carpeta comparan contra el modelo anterior (`pruebas/referencia/modelo-original.js`), para que los resultados de arriba se puedan repetir tal cual.

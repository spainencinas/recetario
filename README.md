# Recetario

App para el móvil y la tableta (Android) con las recetas de casa.

**Dirección para instalarla:** https://spainencinas.github.io/recetario/
(Chrome → ⋮ → Instalar aplicación)

## Qué hace
- **Asistente por voz** (pantalla principal): dices lo que quieres —«he comprado leche», «el jueves cenamos pizza», «a las lentejas ponles menos sal», «añade pan a la compra», «temporizador de 10 minutos», «para Nochebuena somos 20»— y la app lo convierte en acciones (inventario, recetas nuevas o cambiadas, menú, compra, temporizadores, eventos, abrir una receta para cocinar) que revisas antes de hacerlas.
- **Recetas** con paso a paso tipo Thermomix, calculadora de raciones, fotos, categorías, historial de versiones y valoraciones con consejos.
- **Planes:** menú semanal saludable adaptado a la familia (gustos, alergias, lo que come cada uno, costumbres de la casa, temporada), eventos y familia.
- **Inventario:** nevera, congelador y despensa con caducidades; se actualiza por voz, por fotos o a mano; avisa de lo que hay que gastar, congelar o descongelar.
- **Compra:** cantidades reales para lo que coméis, en formatos del súper (Mercadona…), restando lo que ya hay; se pasa a la nota «compra casa» de Google Keep.
- **Cocinar:** varias recetas a la vez, temporizadores con alarma, descontar del inventario al terminar.
- **Tandas:** si se piden muchas raciones y no caben de una vez, la receta se reparte en tandas de Thermomix (una detrás de otra) o en varias ollas de tamaño normal de casa. La capacidad se calcula con los ingredientes y se puede corregir en cada receta. El modelo de Thermomix y las ollas de casa se configuran en Ajustes.
- Todo se guarda en OneDrive (Documentos IA › Recetario) y se comparte con la familia.

## Publicar una versión nueva
Subir los archivos a este repositorio. La app avisa sola con «Hay una versión nueva».

## Datos técnicos
- Registro de Microsoft Entra: `365d3c3b-c1a4-4926-888e-d4236584ea81` (cuentas personales, SPA con URI `https://spainencinas.github.io/recetario/`, permiso `Files.ReadWrite.All`).
- Recetas: `receta-<id>.json`; resto de datos (inventario, menús, compra, familia, ajustes): `_datos.json`; fotos en `fotos/`.
- Asistente por voz (`voz.js`): dictado del móvil (o audio) → Gemini devuelve una lista de acciones → se revisan y se aplican con las funciones de cada sección.
- Tandas (`tandas.js`): `porTanda` en la receta = raciones que caben de una vez (vacío = se calcula); en ajustes, `thermomix` (litros del vaso, 0 = no hay) y `ollas` (litros de cada olla).
- La clave de Gemini y la sesión de Microsoft se guardan solo en cada móvil.

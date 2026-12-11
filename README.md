# Recetario

App para el móvil y la tableta (Android) con las recetas de casa.

**Dirección para instalarla:** https://spainencinas.github.io/recetario/
(Chrome → ⋮ → Instalar aplicación)

## Qué hace
- **Asistente por voz** (pantalla principal): dices lo que quieres —«he comprado leche», «el jueves cenamos pizza», «a las lentejas ponles menos sal», «añade pan a la compra», «temporizador de 10 minutos», «para Nochebuena somos 20»— y la app lo convierte en acciones (inventario, recetas nuevas o cambiadas, menú, compra, temporizadores, eventos, abrir una receta para cocinar) que revisas antes de hacerlas.
- **Recetas** con paso a paso tipo Thermomix, calculadora de raciones, fotos, categorías, historial de versiones y valoraciones con consejos.
- **Planes:** menú saludable adaptado a la familia (gustos, alergias, lo que come cada uno, costumbres de la casa, temporada) para **esta semana y la siguiente**, preparadas juntas para no repetir platos y respetando los días que ya han pasado. El nivel de «saludable» (1-5) tiene objetivos concretos (legumbre, pescado, verdura, fritos, caprichos), se comprueba en el menú que devuelve la IA y se corrige si no encaja; se puede cambiar con el control (y aplicarlo desde hoy) o por voz («quiero comida más/menos saludable»). Eventos y familia.
- **Inventario:** nevera, congelador y despensa con caducidades; se actualiza por voz, por fotos o a mano; avisa de lo que hay que gastar, congelar o descongelar.
- **Compra:** cantidades reales para lo que coméis, en formatos del súper (Mercadona…), restando lo que ya hay; se pasa a la nota «compra casa» de Google Keep.
- **Cocinar:** varias recetas a la vez, temporizadores con alarma, descontar del inventario al terminar.
- **Ticket de la compra:** foto del ticket (cámara o galería, varias fotos si es largo) y se añade solo al inventario: lo fresco a la nevera, lo congelado al congelador y el resto a la despensa, con caducidad estimada. Se puede cambiar de sitio, quitar o deshacer; un ticket repetido no se suma dos veces y se puede tachar lo comprado de la lista de la compra.
- **Comida casera:** natillas, flan, lomo de orza, sopa, crema… con el número de envases, el sitio y una caducidad estimada; se apunta con «🏠 Casero», por voz («he hecho natillas, 6 tarrinas») o al terminar de cocinar una receta. Cada tanda va aparte, «−1» gasta un envase y al decir que os habéis comido alguno se gasta primero lo más antiguo.
- **Lista de la compra → inventario:** «Seleccionar varios» para eliminar o añadir al inventario varios artículos a la vez, y «Añadir lo comprado al inventario». Se colocan solos en nevera, congelador o despensa (con la IA, o con un cálculo propio si no hay clave) y salen de la lista; «Deshacer todo» los devuelve.
- **Tandas:** si se piden muchas raciones y no caben de una vez, la receta se reparte en tandas de Thermomix (una detrás de otra) o en varias ollas de tamaño normal de casa. La capacidad se calcula con los ingredientes y se puede corregir en cada receta. El modelo de Thermomix y las ollas de casa se configuran en Ajustes.
- Todo se guarda en OneDrive (Documentos IA › Recetario) y se comparte con la familia.

## Publicar una versión nueva
Subir los archivos a este repositorio. La app avisa sola con «Hay una versión nueva».

## Datos técnicos
- Registro de Microsoft Entra: `365d3c3b-c1a4-4926-888e-d4236584ea81` (cuentas personales, SPA con URI `https://spainencinas.github.io/recetario/`, permiso `Files.ReadWrite.All`).
- Recetas: `receta-<id>.json`; resto de datos (inventario, menús, compra, familia, ajustes): `_datos.json`; fotos en `fotos/`.
- Ticket (`ticket.js`): Gemini lee las fotos → se añade al inventario en la propia tarea (si la app se cierra a mitad no se duplica) → `tickets` en `_datos.json` guarda tienda, fecha y total para detectar tickets repetidos.
- Asistente por voz (`voz.js`): dictado del móvil (o audio) → Gemini devuelve una lista de acciones → se revisan y se aplican con las funciones de cada sección.
- Tandas (`tandas.js`): `porTanda` en la receta = raciones que caben de una vez (vacío = se calcula); en ajustes, `thermomix` (litros del vaso, 0 = no hay) y `ollas` (litros de cada olla).
- La clave de Gemini y la sesión de Microsoft se guardan solo en cada móvil.

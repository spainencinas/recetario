# Recetario

App para el móvil y la tableta (Android) con las recetas de casa.

**Dirección para instalarla:** https://spainencinas.github.io/recetario/
(Chrome → ⋮ → Instalar aplicación)

## Qué hace
- **Un solo micrófono, en una ventana emergente** (botón flotante en todas las pantallas): se abre encima de la pantalla en la que estás, sin cambiar de página. Dices lo que quieres —«he comprado leche», «el jueves cenamos pizza», «a las lentejas ponles menos sal», «añade pan a la compra», «temporizador de 10 minutos», «para Nochebuena somos 20»— y detecta el tema (inventario, recetas, menú, compra…) y lo convierte en acciones que revisas antes de hacerlas. Sabe desde qué pantalla hablas (la receta abierta, el inventario, la compra, el menú…), sirve para dictar una receta nueva (también subiendo un audio) y para **enseñar a la IA** gustos, alergias, lo que come cada uno, costumbres de la casa y trucos de cada receta. **La app habla** (se puede silenciar con 🔈) y tiene un modo **charla para conoceros**: te pregunta qué le gusta y qué no a cada uno, por qué hacéis varias comidas distintas, qué días no se cocina… y al final enseña lo aprendido para guardarlo.
- **Recetas** con paso a paso tipo Thermomix, calculadora de raciones, fotos, categorías, historial de versiones y valoraciones con consejos.
- **Planes:** menú saludable adaptado a la familia (gustos, alergias, lo que come cada uno, costumbres de la casa, temporada) para **esta semana y la siguiente**, preparadas juntas para no repetir platos y respetando los días que ya han pasado. El nivel de «saludable» (1-5) tiene objetivos concretos (legumbre, pescado, verdura, fritos, caprichos), se comprueba en el menú que devuelve la IA y se corrige si no encaja; se puede cambiar con el control (y aplicarlo desde hoy) o por voz («quiero comida más/menos saludable»). Eventos y familia.
- **Menú con lo que hay en casa:** en Ajustes se elige la creatividad (1-5 puntos). Con poca, el menú tira del inventario y casi no pide comprar; con mucha, propone platos nuevos y pide comprar ciertos productos. Cada plato dice qué falta, el menú resume lo que hay que comprar (con un botón para pasarlo a la compra) y, si pide más de lo que permite la creatividad, la IA lo corrige.
- **Quién come en casa:** «esta semana Pablo está fuera», «mañana los niños comen en casa de los abuelos», «el sábado cenamos fuera» (por voz, desde Google Home o en Planes → Familia). Las raciones del menú, de la compra y de la receta del día se ajustan solas, el menú nuevo lo tiene en cuenta y lo ya hecho se puede reajustar. «Al final Pablo sí come en casa» quita solo a esa persona y esos días.
- **Avisos de hoy con ✓:** lo que caduca o hay que sacar del congelador se marca como hecho y desaparece (también en el otro móvil y en la notificación del día).
- **Descongelar solo lo necesario, por piezas o por peso:** al descongelar (🔥 en el inventario, el ✓ del aviso «saca del congelador», por voz o desde Google Home) se elige cuánto se saca: lo que pide la receta del menú, una comida de casa, la mitad o todo. El pescado y la carne van por piezas aunque se compren a peso (media lubina, 3 de salmón, 4 croquetas): el inventario guarda cuántas piezas hay o las calcula por el peso. Lo demás se queda en el congelador.
- **Días sin cocinar:** «los miércoles no da tiempo a cocinar, descongelamos un táper». Esos días el menú pone un táper de comida casera del congelador y el aviso de la noche antes recuerda sacarlo.
- **Inventario:** nevera, congelador y despensa con caducidades; se actualiza por voz, por fotos o a mano; avisa de lo que hay que gastar, congelar o descongelar.
- **Compra:** cantidades reales para lo que coméis, en formatos del súper (Mercadona…), restando lo que ya hay; se pasa a la nota «compra casa» de Google Keep.
- **Cocinar:** varias recetas a la vez, temporizadores con alarma, descontar del inventario al terminar.
- **Ticket de la compra:** foto del ticket (cámara o galería, varias fotos si es largo) y se añade solo al inventario: lo fresco a la nevera, lo congelado al congelador y el resto a la despensa, con caducidad estimada. Se puede cambiar de sitio, quitar o deshacer; un ticket repetido no se suma dos veces y se puede tachar lo comprado de la lista de la compra.
- **Comida casera:** natillas, flan, lomo de orza, sopa, crema… con el número de envases, el sitio y una caducidad estimada; se apunta con «🏠 Casero», por voz («he hecho natillas, 6 tarrinas») o al terminar de cocinar una receta. Cada tanda va aparte, «−1» gasta un envase y al decir que os habéis comido alguno se gasta primero lo más antiguo.
- **Google Home:** «Ok Google, añade una tarea: berenjenas al frigorífico» (o «hemos gastado la leche», «apunta tomates en la lista de la compra»). El Recetario recoge la tarea de Google Tasks al abrirse y cada pocos minutos, cambia el inventario o la compra y la marca como hecha; los recordatorios normales no se tocan y todo se puede deshacer. Se conecta una vez en Ajustes → Google Home.
- **Lista de la compra → inventario:** «Seleccionar varios» para eliminar o añadir al inventario varios artículos a la vez, y «Añadir lo comprado al inventario». Se colocan solos en nevera, congelador o despensa (con la IA, o con un cálculo propio si no hay clave) y salen de la lista; «Deshacer todo» los devuelve.
- **Tandas:** si se piden muchas raciones y no caben de una vez, la receta se reparte en tandas de Thermomix (una detrás de otra) o en varias ollas de tamaño normal de casa. La capacidad se calcula con los ingredientes y se puede corregir en cada receta. El modelo de Thermomix y las ollas de casa se configuran en Ajustes.
- Todo se guarda en OneDrive (Documentos IA › Recetario) y se comparte con la familia.

## Publicar una versión nueva
Subir los archivos a este repositorio. La app avisa sola con «Hay una versión nueva».

## Datos técnicos
- Registro de Microsoft Entra: `365d3c3b-c1a4-4926-888e-d4236584ea81` (cuentas personales, SPA con URI `https://spainencinas.github.io/recetario/`, permiso `Files.ReadWrite.All`).
- Recetas: `receta-<id>.json`; resto de datos (inventario, menús, compra, familia, ausencias, avisos hechos, ajustes): `_datos.json`; fotos en `fotos/`.
- Ticket (`ticket.js`): Gemini lee las fotos → se añade al inventario en la propia tarea (si la app se cierra a mitad no se duplica) → `tickets` en `_datos.json` guarda tienda, fecha y total para detectar tickets repetidos.
- Asistente por voz (`voz.js`): dictado del móvil (o audio) → Gemini devuelve una lista de acciones → se revisan y se aplican con las funciones de cada sección.
- Google Home (`googlehome.js`): un script de Google Apps Script en la cuenta de la familia (aplicación web, «ejecutar como yo») hace de puente con Google Tasks: lista las tareas pendientes, las marca como hechas o las reabre. La URL se guarda solo en el móvil; solo las tareas que hablan de la cocina pasan a Gemini, que decide si son órdenes o recordatorios. Antes de aplicar una orden se marca como hecha en Google, así otro móvil no la repite.
- Tandas (`tandas.js`): `porTanda` en la receta = raciones que caben de una vez (vacío = se calcula); en ajustes, `thermomix` (litros del vaso, 0 = no hay) y `ollas` (litros de cada olla).
- La clave de Gemini y la sesión de Microsoft se guardan solo en cada móvil.

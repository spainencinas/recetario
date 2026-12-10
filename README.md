# Recetario

App para el móvil y la tableta (Android) con las recetas de casa.

**Dirección para instalarla:** https://spainencinas.github.io/recetario/
(Chrome → ⋮ → Instalar aplicación)

## Qué hace
- **Recetas** con paso a paso tipo Thermomix, calculadora de raciones, fotos, categorías, historial de versiones y valoraciones con consejos.
- **Planes:** menú semanal saludable adaptado a la familia (gustos, alergias, lo que come cada uno, costumbres de la casa, temporada), eventos y familia.
- **Inventario:** nevera, congelador y despensa con caducidades; se actualiza por voz, por fotos o a mano; avisa de lo que hay que gastar, congelar o descongelar.
- **Compra:** cantidades reales para lo que coméis, en formatos del súper (Mercadona…), restando lo que ya hay; se pasa a la nota «compra casa» de Google Keep.
- **Cocinar:** varias recetas a la vez, temporizadores con alarma, descontar del inventario al terminar.
- Todo se guarda en OneDrive (Documentos IA › Recetario) y se comparte con la familia.

## Publicar una versión nueva
Subir los archivos a este repositorio. La app avisa sola con «Hay una versión nueva».

## Datos técnicos
- Registro de Microsoft Entra: `365d3c3b-c1a4-4926-888e-d4236584ea81` (cuentas personales, SPA con URI `https://spainencinas.github.io/recetario/`, permiso `Files.ReadWrite.All`).
- Recetas: `receta-<id>.json`; resto de datos (inventario, menús, compra, familia, ajustes): `_datos.json`; fotos en `fotos/`.
- La clave de Gemini y la sesión de Microsoft se guardan solo en cada móvil.

# Recetario

App para el móvil (Android) con las recetas de casa:

- Recetas guardadas en una carpeta de OneDrive compartida entre los dos.
- Paso a paso tipo Thermomix: qué echar en cada momento, tiempo, temperatura y velocidad.
- Calculadora: cambias una cantidad (o las raciones) y se recalcula todo.
- Temporizadores con alarma y varias recetas a la vez (hasta 4).
- Recetas probadas / por probar, fotos, impresión en papel o PDF.
- Añadir recetas desde una web, por voz o pegando texto (con Gemini).

## Instalar en el móvil

1. Abre en Chrome: https://spainencinas.github.io/recetario/
2. Menú ⋮ → **Instalar aplicación** (o "Añadir a pantalla de inicio").

La app se actualiza sola: cuando haya una versión nueva aparece el aviso **Actualizar**.

## Primera configuración (en cada móvil)

1. Ajustes → **Conectar con Microsoft** (cuenta personal).
2. Móvil de David: **Crear carpeta "Recetario" en mi OneDrive** → **Crear enlace para compartir** → enviarlo.
3. Otro móvil: Ajustes → pegar el enlace → **Usar este enlace**.
4. Ajustes → pegar la clave de Gemini (Google AI Studio) → **Guardar**.

## Publicar cambios

Cambiar `VERSION` en `sw.js` y `APP_VERSION` en `app.js` en cada versión nueva.

## Datos técnicos

- Registro de Microsoft Entra: `365d3c3b-c1a4-4926-888e-d4236584ea81`, cuentas personales,
  plataforma "Aplicación de página única" con URI `https://spainencinas.github.io/recetario/`,
  permiso delegado `Files.ReadWrite.All`.
- Cada receta es `receta-<id>.json` en la carpeta; las fotos van en `fotos/`.
- La clave de Gemini y la sesión de Microsoft se guardan solo en el navegador de cada móvil.

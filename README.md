# Portal de Consultas

Aplicación estática para GitHub Pages que unifica el acceso a tres Google Sheets independientes.

## Módulos

- GLP: hoja `GLP` del primer Google Sheets.
- CLDH: hojas `CLDH_LOJA` y `CLDH_ZAMORA` del primer Google Sheets.
- Transporte: conserva las hojas y bloques que entrega el Apps Script del repositorio actual.
- Catastro industrial: hoja `catastro industrial` del tercer Google Sheets.
- Cuantías domésticas: hoja `cuantias domesticas` del tercer Google Sheets.

## Archivos

- `index.html`: estructura de la aplicación.
- `styles.css`: estilos responsive.
- `config.js`: URL de los tres Apps Script.
- `app.js`: navegación, carga, caché y búsqueda manual.
- `apps-script-tercer-sheets.gs`: Apps Script que se debe instalar en el tercer Google Sheets.
- `manifest.json`, `sw.js`, `assets/`: soporte PWA.

## Configuración del tercer Google Sheets

1. Convierte el archivo Excel adjunto a formato Google Sheets.
2. Comprueba que las pestañas se llamen exactamente:
   - `cuantias domesticas`
   - `catastro industrial`
3. Abre ese Google Sheets y entra en **Extensiones > Apps Script**.
4. Reemplaza el contenido del editor por `apps-script-tercer-sheets.gs`.
5. Guarda el proyecto.
6. Ejecuta `probarLecturaPortal` desde el editor y autoriza los permisos.
7. Comprueba el registro de ejecución: debe indicar los registros de las dos hojas.
8. En **Implementar > Nueva implementación > Aplicación web**:
   - Ejecutar como: tu cuenta.
   - Quién tiene acceso: cualquier persona.
9. Implementa y copia la URL terminada en `/exec`.
10. Abre `config.js` y reemplaza `PEGA_AQUI_LA_URL_DEL_TERCER_APPS_SCRIPT` por la URL real.

## Publicación en GitHub Pages

1. Crea un repositorio nuevo, por ejemplo `ArchLoja/PORTAL_CONSULTAS`.
2. Sube todos los archivos y carpetas de este proyecto a la raíz.
3. En GitHub entra en **Settings > Pages**.
4. Selecciona **Deploy from a branch**, rama `main`, carpeta `/ (root)`.
5. Guarda y espera a que GitHub Pages publique la página.

## Comportamiento del buscador

- No busca mientras se escribe.
- Busca únicamente al pulsar **Buscar** o Enter.
- **Limpiar** borra el texto y los resultados.
- La búsqueda ignora mayúsculas, minúsculas y tildes.
- Busca términos en los campos disponibles de cada registro.
- Cada fuente mantiene su conexión independiente.
- Se guarda una copia local de los datos descargados para consultas posteriores sin conexión.

## Nota sobre Cuantías domésticas

En el Excel recibido, la fila 2 de `cuantias domesticas` tiene títulos visibles en las columnas P, Q y R, pero no en A–O. El Apps Script usa nombres neutrales `Columna A`, `Columna B`, etc., para las columnas que no tienen encabezado. Si el Google Sheets original contiene los encabezados correctos en otra fila, ajusta `headerRow` y `firstDataRow` en `apps-script-tercer-sheets.gs` antes de implementar.

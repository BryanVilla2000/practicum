# Portal de Consultas

Aplicación estática para GitHub Pages que reúne cinco módulos de consulta y conserva las tres fuentes de datos independientes.

## Módulos y fuentes

- **GLP:** hoja `GLP` del primer Google Sheets.
- **CLDH:** hojas `CLDH_LOJA` y `CLDH_ZAMORA` del primer Google Sheets.
- **Transporte:** hojas y bloques entregados por el Apps Script del segundo Google Sheets.
- **Catastro industrial:** hoja `catastro industrial` del tercer Google Sheets.
- **Cuantías domésticas:** hoja `cuantias domesticas` del tercer Google Sheets.

## Archivos

- `index.html`: estructura de la aplicación.
- `styles.css`: estilos responsive.
- `config.js`: URL de los tres Apps Script.
- `app.js`: navegación, carga, caché, búsqueda y enlaces a mapas.
- `manifest.json`, `sw.js`, `assets/`: soporte PWA.

## Configuración de las APIs

Abre `config.js` y comprueba que las tres propiedades (`cldhGlpApi`, `transporteApi` y `catastroApi`) tengan las URL de implementación de Apps Script terminadas en `/exec`.

El tercer Apps Script debe estar implementado como aplicación web y permitir el acceso que requiera el portal. La URL del tercer servicio ya está colocada en el `config.js` de este paquete; si se genera una nueva implementación, reemplázala por la nueva URL.

## Publicación en GitHub Pages

1. Sube el contenido de este ZIP a la raíz del repositorio de GitHub Pages.
2. En **Settings > Pages**, selecciona **Deploy from a branch**, rama `main` y carpeta `/ (root)`.
3. Guarda y espera a que GitHub Pages publique la página.

## Comportamiento

- No busca mientras se escribe: consulta al pulsar **Buscar** o Enter.
- **Limpiar** borra el texto y los resultados.
- La búsqueda ignora mayúsculas, minúsculas y tildes.
- Los datos se cargan al abrir cada módulo y se conserva una copia local para consultas posteriores sin conexión.
- GLP y CLDH muestran la acción **Ver en el mapa**. Si existen coordenadas geográficas válidas, se usan directamente; si no, se intenta localizar el registro mediante su dirección o ubicación textual.
- En las fichas de GLP no se muestran `CÓDIGO EXTERNO`, `LATITUD X`, `LONGITUD Y`, `FECHA CREACIÓN` ni `ARTÍCULO 43`.
- En las fichas de CLDH no se muestran `CORREO ELECTRÓNICO` ni `Columna 17`.
- Los campos excluidos de la ficha no se eliminan ni modifican en Google Sheets.

## Actualización de la aplicación

El nombre de caché del Service Worker se incrementó a `portal-consultas-v2` para que los navegadores descarguen los archivos actualizados. Si un dispositivo conserva una versión antigua, cierra y vuelve a abrir la aplicación con conexión a internet.

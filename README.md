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

El nombre de caché del Service Worker se incrementó a `portal-consultas-v6` para que los navegadores descarguen los archivos actualizados. Si un dispositivo conserva una versión antigua, cierra y vuelve a abrir la aplicación con conexión a internet.


## Reglas de vigencia

- **Cuantías domésticas:** `FECHA DE INGRESO` más los días indicados en `VIGENCIA` calcula la fecha de vencimiento. Se muestra vigente hasta el día de vencimiento inclusive; después aparece caducado.
- **Catastro industrial:** se compara la fecha actual de Ecuador con `FECHA INICIO AUT` y `FECHA FIN AUT`. Los valores `INDEFINIDO`, `INDEFINIDA` y variantes con errores tipográficos que comienzan por `INDEFIN` se consideran vigentes sin fecha de caducidad.
- Si faltan fechas o la vigencia no se puede interpretar, se muestra `SIN INFORMACIÓN`; si la fecha de inicio es futura, se muestra `AÚN NO VIGENTE`.
- En las búsquedas de Catastro Industrial y Cuantías Domésticas, los resultados se priorizan por beneficiario/RUC: si existen registros vigentes, se muestran solo esos; si no existe ninguno vigente, se muestra únicamente el registro más reciente disponible para ese beneficiario.
- Los estados se calculan al mostrar la ficha; no se modifican los datos originales.

## Transporte

- Se ocultan del menú las hojas `CALIBRACION MEDIDORES MASICOS` e `INSP_VALVULAS DE SEGURIDAD`, sin borrar ni modificar las pestañas del Google Sheets.
- Cada consulta de Transporte detecta el año más reciente presente en sus campos de fecha/período y muestra los registros de ese año. No utiliza el año del calendario del dispositivo. Si la hoja no contiene campos reconocibles con año, conserva sus registros sin filtro.


### Icono de instalación

La PWA incluye iconos propios sin marcas: `assets/icon-192.png`, `assets/icon-512.png` y `assets/apple-touch-icon.png`. Se utilizan al instalar el portal en Android y dispositivos compatibles.

/*
 * CONFIGURACIÓN DE CONEXIONES
 * Las dos primeras URL son las que ya utilizan tus repositorios actuales.
 * La tercera se completa después de implementar el Apps Script del tercer Sheets.
 */
window.PORTAL_CONFIG = {
  // Google Sheets 1: GLP + CLDH Loja + CLDH Zamora
  cldhGlpApi: "https://script.google.com/macros/s/AKfycbwi-1s_ddEcj6rDFDGsFWDvgz9em5FtWw8S9H-3WRWv7qS4bXRrn4FlGeDt19cFUuHZ/exec",

  // Google Sheets 2: Transporte
  transporteApi: "https://script.google.com/macros/s/AKfycbzShJDbOcb3eAlMEWFIMq3u7rwcLf-hmKe96sM2KgaR3OLIhouSvbxMhYlThBBlFA/exec",

  // Google Sheets 3: Cuantías domésticas + Catastro industrial.
  // Reemplaza esta dirección por la URL /exec del Apps Script nuevo.
  catastroApi: "https://script.google.com/macros/s/AKfycbxLuZUKa9A_-6Bw_2x6hmo1v6NcJ35BLv87IxVZDcYgwMJiw6W-9187W9R7YPkTP-qN/exec"
};

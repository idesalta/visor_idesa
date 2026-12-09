<div align="center">
  <img src="src/styles/images/logoIDESAok-300x99.png" alt="IDESA - Infraestructura de Datos Espaciales de Salta" width="300" />
  <h1>Visor de Mapas IDESA</h1>
  <p><strong>Visor interactivo de información geográfica de la Provincia de Salta</strong></p>
  <p>
    <a href="https://github.com/idesalta/visor_idesa" target="_blank" rel="noopener noreferrer">
      <img src="https://img.shields.io/badge/GitHub-idesalta%2Fvisor__idesa-680205?style=flat&logo=github" alt="Repositorio GitHub" />
    </a>
    <img src="https://img.shields.io/badge/Plataforma-Argenmap%20v1.27.2-0284c7?style=flat" alt="Argenmap" />
    <img src="https://img.shields.io/badge/OGC-WMS%20%7C%20WFS%20%7C%20WCS-33b560?style=flat" alt="OGC" />
    <img src="https://img.shields.io/badge/Seguridad-Auditor%C3%ADa%20Aprobada-success?style=flat&logo=shield" alt="Seguridad" />
  </p>
</div>

---

## 🌐 Acerca del Proyecto

**MAPAS IDESA** es el visor geográfico interactivo oficial de la **Infraestructura de Datos Espaciales de la Provincia de Salta (IDESA)**. Permite a ciudadanos, investigadores, organismos públicos e instituciones explorar, consultar, superponer y procesar datos espaciales provinciales y nacionales en tiempo real desde cualquier navegador web.

Este desarrollo toma como base tecnológica y funcional el visor de mapas de código abierto **Argenmap v1.27.2**, creado y mantenido por el **Instituto Geográfico Nacional (IGN)** y construido sobre la librería **Leaflet**. A partir de esta base, el equipo de IDESA ha incorporado optimizaciones de rendimiento, personalizaciones estéticas y herramientas cartográficas especializadas.

---

## 🚀 Funcionalidades y Mejoras Incorporadas

### 1. 📦 Geoproceso de Empaquetado y Exportación para QField y QGIS (Paquete para Campo)
* **Preparación offline de proyectos de campo con un clic**: Herramienta accesible desde el menú de geoprocesos (`fa-toolbox`) que permite seleccionar las capas temáticas activas deseadas y recortarlas espacialmente a partir de un polígono o rectángulo trazado en el mapa.
* **Límite de seguridad cartográfico (hasta 25.000 ha / 250 km²)**: Validación en tiempo real del área trazada con Turf.js para garantizar descargas livianas y rápidas, evitando la saturación o caídas de los geoservidores (GeoServer / WFS).
* **Empaquetado automático en memoria (`MiniZip`)**: Genera directamente en el navegador un archivo `.zip` comprimido y auto-contenido, sin requerir software de escritorio ni librerías externas pesadas.
* **Proyecto QGIS listo para abrir (`proyecto_qfield.qgs`)**: El ZIP contiene el proyecto configurado con rutas relativas locales, listo para abrir directamente en QGIS de escritorio o en la app móvil QField (Android / iOS) mediante *"Abrir proyecto local"*.
* **Títulos y nombres de archivo limpios y legibles**: Normalización automática de los identificadores de GeoServer (`fc_parcelas_v20`, `fc_zonas_...`) a títulos humanos amigables (`Parcelas.geojson`, `Servidumbres.geojson`, etc.).
* **Simbología optimizada para campo**: Renderizado vectorial inteligente con polígonos de relleno transparente (`style="no"`) y bordes contrastados para parcelas, catastros y límites departamentales, permitiendo visualizar con total claridad la imagen satelital por debajo.
* **Mapas base conectados integrados**: Inclusión predeterminada en el proyecto de capas base XYZ (**Google Satellite** activa por defecto e **IGN Argenmap** lista para alternar).
* **Ventana modal flotante, arrastrable, redimensionable y minimizable**: Manija de arrastre (`⠿`) y botón de minimización (`—` / `+`) para plegar la ventana y mantener el mapa 100% visible al dibujar.

---

### 2. ✂️ Geoproceso de Recorte de Capas Vectoriales (Clip Layer)
* Permite seleccionar una capa vectorial activa y recortarla espacialmente a partir de un polígono dibujado por el usuario en pantalla.
* Procesamiento geométrico directo en el cliente mediante **Turf.js**.
* El resultado se incorpora automáticamente al árbol de capas como una nueva capa temática con estilo y visualización independiente.

---

### 3. 🔍 Búsqueda Avanzada por Atributos y Consulta Alfanumérica (Filtros AND / OR)
* Acceso directo en la botonera lateral (`fa-filter`) para consultar cualquier capa activa vectorial o de catálogo (por ejemplo Catastro / `fc_parcelas_v20`).
* Carga dinámica de campos reales mediante `DescribeFeatureType` en GeoServer o inspección de propiedades locales.
* Constructor de filtros con condiciones múltiples combinables por lógica `AND` u `OR`.
* Resaltado vectorial sobre el mapa con auto-zoom centrado (`fitBounds`) y fichas de datos en popups interactivos.
* Descarga directa de los elementos seleccionados en formato **KML** (para Google Earth / GPS) y **GeoJSON**, además de visualización en la tabla interactiva de atributos.

---

### 4. 🔄 Panel de Capas Activas y Orden de Superposición (TOC con Drag & Drop)
* Acceso con botón dedicado en la botonera lateral izquierda (`fa-arrow-down-up-across-line`) y badge numérico dinámico en tiempo real.
* **Reorganización interactiva mediante Arrastrar y Soltar (Drag & Drop)**: Permite cambiar el orden de las capas encendidas tomando el tirador `⋮⋮`.
* **Control de superposición en Leaflet y GeoServer WMS**: Aplica de inmediato el orden visual (`zIndex`, `bringToFront` y reordenamiento de subcapas WMS `_subLayers`) para garantizar que la capa superior quede siempre en primer plano.
* **Deslizadores de opacidad continua**: Ajuste individual de 0% a 100% en tiempo real sin interferir con el arrastre de tarjetas.
* **Desactivación sincronizada bidireccional (`🗑️`)**: Al remover una capa activa, se apaga de inmediato en el mapa y en el menú general de capas.
* **Fijación en pantalla (Pin `📌`)**: Permite fijar el panel para interactuar, navegar o consultar el mapa sin que la ventana se cierre al hacer clic.

---

### 5. 🎨 Ventana Flotante de Leyenda y Simbología Oficial
* Botón de paleta de colores en cada capa activa para abrir su simbología oficial generada por GeoServer (`GetLegendGraphic`).
* **Ventana flotante arrastrable con el mouse**: Se puede desplazar a cualquier sector de la pantalla tomando la cabecera.
* **Fondo no bloqueante y sin desenfoque**: El mapa permanece 100% visible, nítido e interactivo por detrás de la ventana.
* **Escala natural 1:1 con scroll vertical**: Ideal para leyendas complejas, anchas o con numerosas clases (como *Suelos del NOA*, *Unidades de Vegetación*, *OTBN*), eliminando distorsiones y permitiendo un desplazamiento fluido.

---

### 6. 🖨️ Módulo Avanzado de Impresión y Exportación Cartográfica a PDF
* **Ventana modal de configuración con vista previa interactiva**: Muestra en tiempo real una simulación fiel de la hoja (A4 o A3) antes de exportar.
* **Aprovechamiento total de página (Sin franjas blancas)**: El mapa llena el 100% del marco cartográfico asignado tanto en orientación **Horizontal (Apaisado)** como **Vertical (Retrato)** mediante recorte centrado (`cropCanvasToRatio`).
* **Diagramación equilibrada de referencias (Leyendas)**: En orientación vertical, las referencias se organizan en 2 columnas balanceadas por altura; en horizontal, se integran en un panel lateral compacto.
* **Captura cartográfica limpia**: Ocultación automática de los controles web de Leaflet durante la exportación.
* **Soporte satelital y WMS sin teselas faltantes**: Verificación activa de carga completa de teselas antes de la captura.
* **Personalización institucional**: Título editable, subtítulo u organismo, logotipo oficial de IDESA, escala gráfica calibrada y rosa de los vientos.

---

### 7. 🎯 Localización por Coordenadas (Sexagesimal GMS y Grados Decimales)
* Integrada en la barra de herramientas superior derecha (`fa-location-crosshairs`).
* Panel interactivo arrastrable con selectores para Grados (°), Minutos ('), Segundos (") y Hemisferio (Sur/Norte, Oeste/Este), además de pestaña para Grados Decimales.
* Sincronización bidireccional instantánea entre ambos formatos al escribir.
* Marcador animado con efecto de pulso, auto-zoom centrado y ficha informativa con botón de copia rápida al portapapeles.

---

### 8. 🔎 Zoom por Ventana (+ y -) (Box Zoom)
* Botones duales en la barra de herramientas para acercar (`fa-magnifying-glass-plus`) y alejar (`fa-magnifying-glass-minus`) mediante el trazado de un recuadro con el mouse.
* Cálculo de encuadre óptimo (`fitBounds`) y soporte para cancelación inmediata mediante la tecla `Escape`.

---

### 9. 🗂️ Estructura Dual del Menú de Capas (Pestañas DATOS y MUNICIPIOS)
* Organización en pestañas superiores dentro del menú de capas:
  * **DATOS:** Temáticas provinciales completas (Límites, Infraestructura, Catastro, Clima, etc.).
  * **MUNICIPIOS:** Coberturas e información geográfica local clasificada por municipio (iniciando con *Rosario de Lerma*).

---

### 10. 🛰️ Mapas Base Satelitales e Híbridos
* Incorporación directa de capas base satelitales y satelitales con etiquetas de alta resolución (**Google Satellite** y **Google Hybrid**), sumadas a los mapas oficiales del **IGN**, **OpenStreetMap** y relieve **Esri Hillshade**.

---

## 🛡️ Mejoras de Seguridad y Endurecimiento Corporativo (Security Hardening)

Esta versión incorpora un saneamiento exhaustivo de seguridad para su despliegue seguro en servidores institucionales y corporativos:

### 1. Eliminación de Ejecución Dinámica de Código (`eval()`) — CWE-95
* **Problema resuelto**: Se eliminaron las llamadas a `eval(this.callback)` en `src/js/entities.js`, reemplazándolas por resolución segura de funciones globales en `window[this.callback]`.
* **Impacto**: El conteo de llamadas `eval()` en todo el código es estrictamente **0**, neutralizando vectores de ejecución arbitraria de scripts.

### 2. Desacople Total del Módulo de Login GeoServer — CWE-287 / CWE-319
* **Problema resuelto**: Se removió el módulo inactivo de login (`login.js`, `login.css`, `#login-wrapper`) que llamaba a endpoints administrativos de GeoServer (`/geoserver/rest/security/self/password`) y transmitía credenciales en Basic Auth.
* **Impacto**: Eliminación de falsos positivos y alertas en auditorías de seguridad por APIs administrativas expuestas. Se preservó el espaciado visual en el navbar.

### 3. Alojamiento Local de Dependencias y Soberanía Tecnológica (Zero CDN Failure)
* **Problema resuelto**: Se eliminó la dependencia externa de Bootstrap hacia servidores de documentación (`getbootstrap.com/docs/...`).
* **Impacto**: Bootstrap 3.3.7 (`dist/css/bootstrap.min.css` y `dist/js/bootstrap.min.js`) y las fuentes *Glyphicons* (`dist/fonts/`) se alojan localmente dentro del proyecto, garantizando funcionamiento 100% autónomo, mayor velocidad y cero fallos por políticas SRI o bloqueos de red.

### 4. Remediación de Dependencias Obsoletas con CVEs (SCA)
* **Problema resuelto**: Se retiró `marked.js 2.0.0`, librería en desuso que registraba vulnerabilidades conocidas de XSS y ReDoS (CVE-2022-21680 y CVE-2022-21681).
* **Impacto**: Código libre de CVEs detectables en escaneos de dependencias.

### 5. Mitigación de Cross-Site Scripting en Carga de Archivos (DOM XSS) — CWE-79
* **Problema resuelto**: Nombres de archivos y atributos en capas cargadas por usuarios se renderizaban mediante `.innerHTML`.
* **Impacto**: Se actualizaron las funciones de renderizado en `openfiles.js` utilizando `.textContent`, neutralizando cualquier inyección maliciosa en Shapefiles o GeoJSON.

### 6. Estabilización Geométrica del Navbar y Barra de Búsqueda
* **Problema resuelto**: Se fijó la alineación vertical y margen horizontal de la barra de búsqueda en `src/styles/css/main.css` (`display: flex; align-items: center; margin: 0; margin-left: 20px;`), asegurando que *"Buscar lugar..."* quede perfectamente nivelado y centrado dentro del encabezado sin desfasajes.

### 7. Exclusión de Archivos y Carpetas Residuales (Information Disclosure)
* **Problema resuelto**: Se excluyeron del árbol productivo carpetas históricas de desarrollo (`anterior/`, `stats/`, `gestion datos_json/`, `.github/`, `.vscode/` y `src/config/backups/`), dejando únicamente los archivos estrictamente requeridos para la ejecución web.

---

## 📂 Estructura de Componentes en Producción

```text
con_seguridad/
├── index.html                          # Punto de entrada seguro y depurado
├── SEGURIDAD_DEPLOYMENT.md             # Guía de cabeceras HTTP para SysAdmins
├── dist/
│   ├── css/
│   │   └── bootstrap.min.css           # Bootstrap 3.3.7 alojado localmente
│   ├── js/
│   │   └── bootstrap.min.js            # Bootstrap JS alojado localmente
│   └── fonts/                          # Glyphicons, FontAwesome y tipografías
└── src/
    ├── config/
    │   ├── data.json                   # Catálogo jerárquico de capas IDESA
    │   ├── preferences.json            # Configuración general y estilos
    │   └── default/                    # Simbologías y estilos predeterminados
    ├── styles/
    │   └── css/main.css                # Estilos globales y reglas responsive
    └── js/
        ├── app.js                      # Inicialización centralizada
        ├── entities.js                 # Modelo de capas (libre de eval)
        ├── map/                        # Lógica cartográfica Leaflet
        ├── plugins/                    # Plugins espaciales y de compresión
        ├── utils/                      # Utilidades y funciones analíticas
        └── components/
            ├── geoprocessing/          # Paquete QField/QGIS y Recorte de Capas
            ├── activeLayersOrder/      # TOC, Drag & Drop y Opacidad
            ├── attributeSearch/        # Búsqueda avanzada por atributos
            ├── coordinateLocator/      # Localizador de coordenadas
            ├── boxZoom/                # Zoom por Ventana (+ y -)
            ├── pdfPrinter/             # Módulo de exportación PDF
            ├── openfiles/              # Carga de archivos locales (sanitizada)
            └── toolbar/                # Gestión de herramientas
```

---

## 🛠️ Tecnologías y Librerías

* **Motor Cartográfico**: [Leaflet 1.6.0](https://leafletjs.com/)
* **Plataforma Base**: [Argenmap v1.27.2](https://github.com/ign-argentina/argenmap) (IGN Argentina)
* **Framework y Estilos**: Bootstrap 3.3.7 (Local), jQuery 3.7.0, FontAwesome 6, Boxicons
* **Análisis Espacial en Navegador**: Turf.js
* **Empaquetado Offline**: MiniZip (JSZip)
* **Interoperabilidad OGC**: WMS 1.1.1 / 1.3.0, WFS 1.0.0 / 2.0.0, WCS
* **Exportación Cartográfica**: jsPDF, html2canvas

---

## 📄 Créditos y Licencia

Desarrollado y mantenido por el equipo técnico de la **Infraestructura de Datos Espaciales de Salta (IDESA)** sobre la plataforma de código abierto **Argenmap** del **Instituto Geográfico Nacional (IGN)**. Código abierto bajo licencia MIT / Apache 2.0.

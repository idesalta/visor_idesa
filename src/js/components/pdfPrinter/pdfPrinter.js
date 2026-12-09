/**
 * Clase para el control de impresión/guardado en PDF del visor Leaflet IDESA.
 * Incorpora modal interactivo de configuración y vista previa en tiempo real idéntica al resultado,
 * selección de orientación (horizontal/vertical) con llenado completo del marco (sin espacios en blanco),
 * títulos personalizados, eliminación total de controles Leaflet en la impresión,
 * soporte satelital sin teselas faltantes (carga completa con CORS),
 * captura fiel de capas vectoriales/recortes, y referencias/leyendas equilibradas.
 *
 * @requires jsPDF - Biblioteca para generación de PDF
 * @requires html2canvas - Biblioteca para captura DOM del mapa
 */
class PdfPrinter {
  /**
   * Inicializa el componente de impresión PDF.
   * @param {Object} [options={}] - Opciones de configuración
   */
  constructor(options = {}) {
    this.config = {
      timeout: options.timeout || 20000,
      defaultTitle: "MAPAS IDESA - Salta",
      defaultSubtitle: "Infraestructura de Datos Espaciales de la Provincia de Salta",
      ...options,
    };

    this.state = "idle";
    this.elem = null;
    this.handlers = [];
    this.modalElem = null;

    // Configuración actual del usuario para el PDF
    this.printSettings = {
      title: this.config.defaultTitle,
      subtitle: this.config.defaultSubtitle,
      orientation: "landscape", // 'landscape' | 'portrait'
      format: "a4",             // 'a4' | 'a3'
      includeLegends: true,
      includeScale: true,
      includeDate: true,
      includeLogo: true,
      includeBorder: true,
    };

    this.cachedRawCanvas = null;
    this.logoCache = null;
    this.modalSessionId = 0;
  }

  /**
   * Crea y agrega el botón de control al mapa.
   */
  createComponent() {
    if (window.innerWidth <= 1150) {
      return;
    }
    try {
      if (this.elem) {
        this.destroy();
      }

      const elem = document.createElement("div");
      elem.className = "leaflet-bar leaflet-control";
      elem.id = "pdfPrinter";
      elem.innerHTML = `
        <a class="iconPDF-container" title="Imprimir / Guardar en PDF" role="button" tabindex="0" aria-label="Imprimir o guardar en PDF">
          <i id="iconPDF" class="fas fa-print" aria-hidden="true"></i>
        </a>
      `;

      const icon = elem.querySelector(".iconPDF-container");
      if (icon) {
        const keydownHandler = (e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            this.openModal();
          }
        };
        icon.addEventListener("keydown", keydownHandler);
        this.handlers.push({ el: icon, type: "keydown", fn: keydownHandler });

        const clickHandler = () => this.openModal();
        icon.onclick = clickHandler;
        this.handlers.push({ el: icon, type: "click", fn: clickHandler });
      }

      const container =
        document.querySelector(".leaflet-top.leaflet-left") ||
        document.querySelector(".leaflet-control-container .leaflet-top.leaflet-left") ||
        document.querySelector("#mapa .leaflet-top.leaflet-left");

      if (!container) {
        throw new Error("No se encontró el contenedor de controles de Leaflet");
      }

      container.append(elem);
      this.elem = elem;
    } catch (e) {
      console.error("Error creando el componente PdfPrinter:", e);
    }
  }

  /**
   * Abre el modal de configuración y vista previa de impresión.
   */
  async openModal() {
    if (this.modalElem) {
      this.closeModal();
    }

    const mapObj = window.mapa || window.map;
    if (!mapObj) {
      alert("No se encontró el mapa activo para imprimir.");
      return;
    }

    // Inicializar títulos desde configuración si existen
    if (typeof app !== "undefined" && app.title) {
      this.printSettings.title = app.title;
    }

    const capasActivas = this.#getActiveLayersWithLegends();

    // Crear DOM del modal
    const overlay = document.createElement("div");
    overlay.id = "pdf-modal-overlay";
    overlay.innerHTML = `
      <div class="pdf-modal-dialog" role="dialog" aria-modal="true" aria-labelledby="pdf-modal-title">
        <div class="pdf-modal-header">
          <h3 id="pdf-modal-title">
            <i class="fas fa-file-pdf"></i> Imprimir / Guardar Mapa en PDF
          </h3>
          <button class="pdf-modal-close-btn" id="pdf-btn-close" title="Cerrar">&times;</button>
        </div>

        <div class="pdf-modal-body">
          <!-- Columna Izquierda: Configuración -->
          <div class="pdf-modal-settings">
            <div class="pdf-form-group">
              <label for="pdf-input-title">Título del Mapa</label>
              <input type="text" id="pdf-input-title" class="pdf-form-control" value="${this.#escapeHtml(this.printSettings.title)}" placeholder="Ej: Mapa de Cobertura Vegetal - Salta" />
            </div>

            <div class="pdf-form-group">
              <label for="pdf-input-subtitle">Subtítulo / Organismo</label>
              <input type="text" id="pdf-input-subtitle" class="pdf-form-control" value="${this.#escapeHtml(this.printSettings.subtitle)}" placeholder="Ej: IDESA - Ministerio de Producción" />
            </div>

            <div class="pdf-form-group">
              <label>Orientación de la Página</label>
              <div class="pdf-orientation-selector">
                <button type="button" class="pdf-orient-btn ${this.printSettings.orientation === 'landscape' ? 'active' : ''}" data-orientation="landscape">
                  <i class="fas fa-image"></i>
                  <span>Horizontal (Apaisado)</span>
                </button>
                <button type="button" class="pdf-orient-btn ${this.printSettings.orientation === 'portrait' ? 'active' : ''}" data-orientation="portrait">
                  <i class="fas fa-portrait"></i>
                  <span>Vertical (Retrato)</span>
                </button>
              </div>
            </div>

            <div class="pdf-form-group">
              <label for="pdf-input-format">Formato de Hoja</label>
              <select id="pdf-input-format" class="pdf-form-control">
                <option value="a4" ${this.printSettings.format === 'a4' ? 'selected' : ''}>A4 (210 × 297 mm)</option>
                <option value="a3" ${this.printSettings.format === 'a3' ? 'selected' : ''}>A3 (297 × 420 mm)</option>
              </select>
            </div>

            <div class="pdf-form-group">
              <label>Contenido a Incluir</label>
              <div class="pdf-checkbox-group">
                <label class="pdf-checkbox-label">
                  <input type="checkbox" id="pdf-check-legends" ${this.printSettings.includeLegends ? 'checked' : ''} />
                  <span>Incluir referencias / capas activas (${capasActivas.length})</span>
                </label>
                <label class="pdf-checkbox-label">
                  <input type="checkbox" id="pdf-check-scale" ${this.printSettings.includeScale ? 'checked' : ''} />
                  <span>Incluir escala gráfica y norte</span>
                </label>
                <label class="pdf-checkbox-label">
                  <input type="checkbox" id="pdf-check-date" ${this.printSettings.includeDate ? 'checked' : ''} />
                  <span>Incluir fecha y hora</span>
                </label>
                <label class="pdf-checkbox-label">
                  <input type="checkbox" id="pdf-check-logo" ${this.printSettings.includeLogo ? 'checked' : ''} />
                  <span>Incluir logotipo de IDESA</span>
                </label>
                <label class="pdf-checkbox-label">
                  <input type="checkbox" id="pdf-check-border" ${this.printSettings.includeBorder ? 'checked' : ''} />
                  <span>Incluir marco cartográfico</span>
                </label>
              </div>
            </div>

            ${capasActivas.length >= 6 ? `
            <div class="pdf-many-layers-notice">
              <i class="fas fa-exclamation-triangle"></i>
              <span>Tenés <strong>${capasActivas.length} capas activas</strong>. Con más de 5–6 capas simultáneas la carga de teselas puede demorar más y las referencias se distribuirán en 2 columnas.</span>
            </div>
            ` : ''}
          </div>

          <!-- Columna Derecha: Vista Previa en Vivo -->
          <div class="pdf-modal-preview-pane">
            <div class="pdf-preview-title">Vista Previa del Documento (Fiel al PDF)</div>
            <div class="pdf-preview-sheet-wrapper">
              <div id="pdf-preview-sheet" class="pdf-preview-sheet ${this.printSettings.orientation}">
                <div class="pdf-pv-header" id="pv-header">
                  <img src="src/styles/images/logoIDESAok-300x99.png" class="pdf-pv-logo" id="pv-logo" alt="IDESA" />
                  <div class="pdf-pv-title-box">
                    <div class="pdf-pv-title" id="pv-title">${this.#escapeHtml(this.printSettings.title)}</div>
                    <div class="pdf-pv-subtitle" id="pv-subtitle">${this.#escapeHtml(this.printSettings.subtitle)}</div>
                  </div>
                  <div class="pdf-pv-date" id="pv-date">${new Date().toLocaleDateString('es-AR')}</div>
                </div>

                <div class="pdf-pv-body ${this.printSettings.orientation}" id="pv-body">
                  <div class="pdf-pv-map-container" id="pv-map-container">
                    <div id="pv-map-placeholder" style="font-size: 8px; color: #64748b; text-align: center;">
                      <i class="fas fa-map" style="font-size: 16px; margin-bottom: 4px; display: block;"></i>
                      Generando vista previa...
                    </div>
                    <div class="pdf-pv-north" id="pv-north">N ↑</div>
                    <div class="pdf-pv-scale" id="pv-scale">Escala</div>
                  </div>

                  <div class="pdf-pv-legends" id="pv-legends">
                    <div class="pdf-pv-legend-title">REFERENCIAS</div>
                    <div id="pv-layers-list">
                      ${capasActivas.slice(0, 6).map(c => `
                        <div class="pdf-pv-layer-item">
                          <span class="pdf-pv-swatch" ${c.vectorStyles && c.vectorStyles[0] ? `style="background:${this.#escapeHtml(c.vectorStyles[0].fillColor || c.vectorStyles[0].color || '#680205')}"` : ''}></span>
                          <span>${this.#escapeHtml(c.titulo)}</span>
                        </div>
                      `).join('')}
                      ${capasActivas.length > 6 ? `<div style="font-size:6px;color:#888;">+ ${capasActivas.length - 6} capas más</div>` : ''}
                    </div>
                  </div>
                </div>

                <div class="pdf-pv-footer">
                  <span>Coordenadas / Zoom</span>
                  <span>Visor IDESA - Salta</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        <div class="pdf-modal-footer">
          <button type="button" class="pdf-btn pdf-btn-cancel" id="pdf-btn-cancel">Cancelar</button>
          <button type="button" class="pdf-btn pdf-btn-secondary" id="pdf-btn-print-direct">
            <i class="fas fa-print"></i> Imprimir
          </button>
          <button type="button" class="pdf-btn pdf-btn-primary" id="pdf-btn-download">
            <i class="fas fa-download"></i> Descargar PDF
          </button>
        </div>
      </div>
    `;

    document.body.appendChild(overlay);
    this.modalElem = overlay;
    const sessionId = ++this.modalSessionId;

    // Conectar eventos del modal
    this.#setupModalEvents();

    // Actualizar miniatura del mapa para la vista previa en vivo
    this.#updatePreviewMapThumbnail(sessionId);
  }

  /**
   * Cierra y destruye el modal.
   */
  closeModal() {
    this.modalSessionId++;
    if (this.modalElem && document.body.contains(this.modalElem)) {
      document.body.removeChild(this.modalElem);
    }
    this.modalElem = null;
    this.cachedRawCanvas = null;
    this.#restoreMapControlsVisibility();
  }

  /**
   * Configura listeners de inputs y botones del modal.
   * @private
   */
  #setupModalEvents() {
    const titleInput = document.getElementById("pdf-input-title");
    const subtitleInput = document.getElementById("pdf-input-subtitle");
    const formatSelect = document.getElementById("pdf-input-format");
    const checkLegends = document.getElementById("pdf-check-legends");
    const checkScale = document.getElementById("pdf-check-scale");
    const checkDate = document.getElementById("pdf-check-date");
    const checkLogo = document.getElementById("pdf-check-logo");

    const updatePreview = () => {
      this.printSettings.title = titleInput.value.trim() || this.config.defaultTitle;
      this.printSettings.subtitle = subtitleInput.value.trim();
      this.printSettings.format = formatSelect.value;
      this.printSettings.includeLegends = checkLegends.checked;
      this.printSettings.includeScale = checkScale.checked;
      this.printSettings.includeDate = checkDate.checked;
      this.printSettings.includeLogo = checkLogo.checked;

      // Actualizar vista previa en DOM
      const pvTitle = document.getElementById("pv-title");
      if (pvTitle) pvTitle.textContent = this.printSettings.title;

      const pvSub = document.getElementById("pv-subtitle");
      if (pvSub) pvSub.textContent = this.printSettings.subtitle;

      const pvDate = document.getElementById("pv-date");
      if (pvDate) pvDate.style.display = this.printSettings.includeDate ? "block" : "none";

      const pvLogo = document.getElementById("pv-logo");
      if (pvLogo) pvLogo.style.display = this.printSettings.includeLogo ? "block" : "none";

      const pvLegends = document.getElementById("pv-legends");
      if (pvLegends) pvLegends.style.display = this.printSettings.includeLegends ? "block" : "none";

      const pvNorth = document.getElementById("pv-north");
      const pvScale = document.getElementById("pv-scale");
      if (pvNorth) pvNorth.style.display = this.printSettings.includeScale ? "block" : "none";
      if (pvScale) pvScale.style.display = this.printSettings.includeScale ? "block" : "none";

      // Renderizar miniatura recortada según orientación
      this.#renderCroppedPreviewThumbnail();
    };

    titleInput.addEventListener("input", updatePreview);
    subtitleInput.addEventListener("input", updatePreview);
    formatSelect.addEventListener("change", updatePreview);
    checkLegends.addEventListener("change", updatePreview);
    checkScale.addEventListener("change", updatePreview);
    checkDate.addEventListener("change", updatePreview);
    checkLogo.addEventListener("change", updatePreview);

    // Botones de orientación
    const orientBtns = this.modalElem.querySelectorAll(".pdf-orient-btn");
    orientBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        orientBtns.forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        this.printSettings.orientation = btn.dataset.orientation;

        const sheet = document.getElementById("pdf-preview-sheet");
        const pvBody = document.getElementById("pv-body");
        if (sheet && pvBody) {
          sheet.className = `pdf-preview-sheet ${this.printSettings.orientation}`;
          pvBody.className = `pdf-pv-body ${this.printSettings.orientation}`;
        }
        updatePreview();
      });
    });

    // Cerrar / Cancelar
    document.getElementById("pdf-btn-close").onclick = () => this.closeModal();
    document.getElementById("pdf-btn-cancel").onclick = () => this.closeModal();

    // Generar PDF y Descargar
    document.getElementById("pdf-btn-download").onclick = () => this.#processPrint(false);

    // Generar PDF e Imprimir directamente
    document.getElementById("pdf-btn-print-direct").onclick = () => this.#processPrint(true);
  }

  /**
   * Determina qué elementos del DOM deben excluirse de la captura de html2canvas
   * sin alterar la visibilidad de los controles reales en pantalla.
   * @param {HTMLElement} el
   * @returns {boolean}
   * @private
   */
  #shouldIgnoreElementForCapture(el) {
    if (!el) return false;
    if (
      el.id === "pdf-modal-overlay" ||
      el.id === "pdfPrinter" ||
      el.id === "hideBtnLeft" ||
      el.id === "hideBtnRight"
    ) {
      return true;
    }
    if (el.classList && el.classList.contains("leaflet-control-container")) {
      return true;
    }
    return false;
  }

  /**
   * Restaura preventivamente la visibilidad del contenedor de controles Leaflet.
   * @private
   */
  #restoreMapControlsVisibility() {
    const controlContainer = document.querySelector("#mapa .leaflet-control-container");
    if (controlContainer && controlContainer.style.display === "none") {
      controlContainer.style.display = "";
    }
  }

  /**
   * Ejecuta html2canvas con un tiempo máximo de espera para evitar bloqueos en vistas con muchas capas/teselas.
   * @private
   */
  #runHtml2CanvasWithTimeout(mapElem, options, timeoutMs = 8000) {
    let timerId = null;
    const timeoutPromise = new Promise((_, reject) => {
      timerId = setTimeout(() => {
        reject(new Error(`Tiempo de espera agotado en captura (${timeoutMs} ms)`));
      }, timeoutMs);
    });
    return Promise.race([
      html2canvas(mapElem, options),
      timeoutPromise,
    ]).finally(() => {
      if (timerId) clearTimeout(timerId);
    });
  }

  /**
   * Captura una copia inicial del mapa para la vista previa y la recorta a la proporción exacta.
   * Reutiliza la caché del navegador (useCORS: false) y renderiza el canvas directamente para evitar
   * fallos CORS/SecurityError con mapas base de Google o WMS externos.
   * @private
   */
  async #updatePreviewMapThumbnail(sessionId) {
    try {
      const mapElem = document.getElementById("mapa");
      if (!mapElem || typeof html2canvas === "undefined") return;

      const rawCanvas = await this.#runHtml2CanvasWithTimeout(
        mapElem,
        {
          useCORS: false,
          allowTaint: true,
          scale: 0.5,
          logging: false,
          imageTimeout: 10000,
          ignoreElements: (el) => this.#shouldIgnoreElementForCapture(el),
        },
        20000
      );

      if (!this.modalElem || this.modalSessionId !== sessionId || this.state === "processing") return;

      this.cachedRawCanvas = rawCanvas;
      this.#renderCroppedPreviewThumbnail();
    } catch (e) {
      console.debug("No se pudo generar miniatura exacta para preview:", e);
      if (this.modalElem && this.modalSessionId === sessionId) {
        const placeholder = document.getElementById("pv-map-placeholder");
        if (placeholder) {
          placeholder.innerHTML = `
            <i class="fas fa-map" style="font-size: 16px; margin-bottom: 4px; display: block;"></i>
            Vista previa lista al imprimir
          `;
        }
      }
    }
  }

  /**
   * Recorta la miniatura del mapa para que coincida exactamente con la proporción del PDF (sin franjas blancas).
   * Renderiza el elemento <canvas> directamente sin toDataURL() para admitir capas sin cabecera CORS.
   * @private
   */
  #renderCroppedPreviewThumbnail() {
    const container = document.getElementById("pv-map-container");
    if (!container || !this.cachedRawCanvas) return;

    // Calcular la proporción exacta del marco en el PDF según orientación
    const isLandscape = this.printSettings.orientation === "landscape";
    const targetRatio = isLandscape ? (200 / 166) : (194 / 175);

    const croppedCanvas = this.#cropCanvasToRatio(this.cachedRawCanvas, targetRatio);
    croppedCanvas.className = "pdf-pv-map-thumb";
    croppedCanvas.style.width = "100%";
    croppedCanvas.style.height = "100%";
    croppedCanvas.style.objectFit = "cover";
    croppedCanvas.style.display = "block";
    croppedCanvas.setAttribute("aria-label", "Vista previa mapa");

    container.innerHTML = `
      <div class="pdf-pv-north" id="pv-north" style="display:${this.printSettings.includeScale ? 'block' : 'none'}">N ↑</div>
      <div class="pdf-pv-scale" id="pv-scale" style="display:${this.printSettings.includeScale ? 'block' : 'none'}">Escala gráfica</div>
    `;
    container.prepend(croppedCanvas);
  }

  /**
   * Recorta un canvas centrado para que coincida exactamente con la relación de aspecto objetivo (sin barras blancas).
   * @private
   */
  #cropCanvasToRatio(srcCanvas, targetRatio) {
    const srcW = srcCanvas.width;
    const srcH = srcCanvas.height;
    if (!srcW || !srcH) return srcCanvas;
    const srcRatio = srcW / srcH;

    let cropW, cropH, cropX, cropY;

    if (srcRatio > targetRatio) {
      // El canvas es más ancho: recortar los extremos laterales centrando el área
      cropH = srcH;
      cropW = Math.round(srcH * targetRatio);
      cropX = Math.round((srcW - cropW) / 2);
      cropY = 0;
    } else {
      // El canvas es más alto: recortar superior e inferior centrando el área
      cropW = srcW;
      cropH = Math.round(srcW / targetRatio);
      cropX = 0;
      cropY = Math.round((srcH - cropH) / 2);
    }

    const croppedCanvas = document.createElement("canvas");
    croppedCanvas.width = cropW;
    croppedCanvas.height = cropH;
    const ctx = croppedCanvas.getContext("2d");
    ctx.drawImage(srcCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);

    return croppedCanvas;
  }

  /**
   * Procesa la captura y generación del PDF con feedback visual.
   * @param {boolean} directPrint - Si es true, abre el diálogo de impresión nativo
   * @private
   */
  async #processPrint(directPrint = false) {
    if (this.state === "processing") return;
    this.modalSessionId++;

    const downloadBtn = document.getElementById("pdf-btn-download");
    const printBtn = document.getElementById("pdf-btn-print-direct");
    const origDownloadHtml = downloadBtn ? downloadBtn.innerHTML : "";
    const origPrintHtml = printBtn ? printBtn.innerHTML : "";

    try {
      this.state = "processing";
      if (downloadBtn) {
        downloadBtn.disabled = true;
        downloadBtn.innerHTML = '<span class="pdf-spinner"></span> Procesando mapa...';
      }
      if (printBtn) {
        printBtn.disabled = true;
      }

      const mapObj = window.mapa || window.map;
      const mapElem = document.getElementById("mapa");
      if (!mapObj || !mapElem) {
        throw new Error("No se encontró el mapa activo.");
      }

      // 1. Capturar mapa con soporte CORS satelital robusto (garantizando teselas 100% cargadas)
      const canvas = await this.#captureMapRobustly(mapObj, mapElem);

      // 2. Componer documento PDF cartográfico
      const pdf = await this.#createPDFDocument(canvas, mapObj);

      // 3. Descargar o Imprimir
      if (directPrint) {
        pdf.autoPrint();
        const blobUrl = pdf.output("bloburl");
        window.open(blobUrl, "_blank");
      } else {
        const filename = this.#generateFilename();
        pdf.save(filename);
      }

      this.closeModal();
    } catch (error) {
      console.error("Error al generar PDF:", error);
      alert("Hubo un problema al generar el PDF: " + (error.message || error));
    } finally {
      this.state = "idle";
      if (downloadBtn) {
        downloadBtn.disabled = false;
        downloadBtn.innerHTML = origDownloadHtml;
      }
      if (printBtn) {
        printBtn.disabled = false;
        printBtn.innerHTML = origPrintHtml;
      }
    }
  }

  /**
   * Captura el mapa de forma robusta resolviendo bloqueos CORS, teselas satelitales y capas vectoriales.
   * @param {L.Map} mapObj
   * @param {HTMLElement} mapElem
   * @returns {Promise<HTMLCanvasElement>}
   * @private
   */
  async #captureMapRobustly(mapObj, mapElem) {
    let tempEsriLayer = null;
    let googleLayerToRestore = null;
    let origGoogleOpacity = 1;

    try {
      // --- PASO 1: Solución Satelital Sin Teselas Faltantes (CORS Fix Seguro) ---
      mapObj.eachLayer((layer) => {
        if (
          layer instanceof L.TileLayer &&
          layer._url &&
          (layer._url.includes("google.com") || layer._url.includes("lyrs=s") || layer._url.includes("lyrs=y"))
        ) {
          googleLayerToRestore = layer;
        }
      });

      if (googleLayerToRestore) {
        origGoogleOpacity =
          typeof googleLayerToRestore.options?.opacity === "number"
            ? googleLayerToRestore.options.opacity
            : 1;
        tempEsriLayer = L.tileLayer(
          "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
          {
            crossOrigin: true,
            maxZoom: 19,
            attribution: "Tiles &copy; Esri",
          }
        );
        tempEsriLayer.addTo(mapObj);
        tempEsriLayer.bringToBack();

        // Esperar a que las teselas satelitales carguen antes de ocultar la capa de Google
        await new Promise((resolve) => {
          let resolved = false;
          const finish = () => {
            if (!resolved) {
              resolved = true;
              resolve();
            }
          };
          tempEsriLayer.once("load", finish);
          setTimeout(finish, 6000);
        });

        googleLayerToRestore.setOpacity(0);
      }

      // --- PASO 2: Asegurar que todas las teselas de cualquier capa (WMS / Base) hayan finalizado ---
      const allTileImages = Array.from(mapElem.querySelectorAll("img.leaflet-tile"));
      const pendingTiles = allTileImages.filter((img) => !img.complete);
      if (pendingTiles.length > 0) {
        await Promise.all(
          pendingTiles.map(
            (img) =>
              new Promise((res) => {
                img.addEventListener("load", res, { once: true });
                img.addEventListener("error", res, { once: true });
                setTimeout(res, 6000); // Límite prudente para redes lentas o múltiples capas
              })
          )
        );
      }

      // Pausa técnica para que el navegador termine de pintar las teselas y SVGs
      await new Promise((res) => setTimeout(res, 300));

      // Asegurar que los SVG de Leaflet tengan dimensiones explícitas
      const mapRect = mapElem.getBoundingClientRect();
      const svgs = mapElem.querySelectorAll("svg.leaflet-zoom-animated");
      svgs.forEach((svg) => {
        if (!svg.getAttribute("width")) svg.setAttribute("width", `${mapRect.width}`);
        if (!svg.getAttribute("height")) svg.setAttribute("height", `${mapRect.height}`);
      });

      // --- PASO 3: Captura mediante html2canvas (excluyendo controles vía ignoreElements) con fallback ---
      const activeLayersCount = this.#getActiveLayersWithLegends().length;
      const captureScale = activeLayersCount >= 6 ? 1.25 : (window.devicePixelRatio > 1 ? 1.5 : 2);
      const captureTimeout = Math.max(this.config.timeout || 20000, activeLayersCount >= 6 ? 35000 : 25000);

      let canvas = null;
      if (typeof html2canvas !== "undefined") {
        try {
          canvas = await this.#runHtml2CanvasWithTimeout(
            mapElem,
            {
              useCORS: true,
              allowTaint: false,
              scale: captureScale,
              logging: false,
              imageTimeout: 8000,
              ignoreElements: (el) => this.#shouldIgnoreElementForCapture(el),
            },
            captureTimeout
          );
        } catch (canvasErr) {
          console.warn("html2canvas tuvo un inconveniente, reintentando a escala 1:", canvasErr);
          try {
            canvas = await this.#runHtml2CanvasWithTimeout(
              mapElem,
              {
                useCORS: true,
                allowTaint: false,
                scale: 1,
                logging: false,
                imageTimeout: 6000,
                ignoreElements: (el) => this.#shouldIgnoreElementForCapture(el),
              },
              15000
            );
          } catch (retryErr) {
            console.warn("Reintento html2canvas falló, usando fallback leafletImage:", retryErr);
          }
        }
      }

      // Fallback a leafletImage en caso extraordinario (con timeout corto si solo hay WMS)
      if (!canvas && typeof window.leafletImage !== "undefined") {
        canvas = await new Promise((resolve, reject) => {
          const timeoutId = setTimeout(() => {
            reject(
              new Error(
                "Tiempo de espera agotado al capturar el mapa. Si tenés muchas capas activas o conexión lenta, probá desactivar algunas capas e intentar nuevamente."
              )
            );
          }, 12000);

          window.leafletImage(mapObj, (err, c) => {
            clearTimeout(timeoutId);
            if (err || !c) reject(err || new Error("Canvas no generado"));
            else resolve(c);
          });
        });
      }

      if (!canvas) {
        throw new Error("No fue posible capturar el lienzo del mapa.");
      }

      return canvas;
    } finally {
      // --- PASO 4: Restaurar estado original del mapa ---
      if (tempEsriLayer && mapObj.hasLayer(tempEsriLayer)) {
        mapObj.removeLayer(tempEsriLayer);
      }
      if (googleLayerToRestore) {
        googleLayerToRestore.setOpacity(origGoogleOpacity);
      }
      this.#restoreMapControlsVisibility();
    }
  }

  /**
   * Crea y compone el documento PDF cartográfico con jsPDF.
   * @param {HTMLCanvasElement} canvas
   * @param {L.Map} mapObj
   * @returns {Promise<jsPDF>}
   * @private
   */
  async #createPDFDocument(canvas, mapObj) {
    const PDFClass = window.jspdf ? window.jspdf.jsPDF : window.jsPDF;
    if (typeof PDFClass === "undefined") {
      throw new Error("jsPDF no se encuentra cargado en la aplicación.");
    }

    const orientation = this.printSettings.orientation; // 'landscape' | 'portrait'
    const format = this.printSettings.format;           // 'a4' | 'a3'

    const pdf = new PDFClass({
      orientation: orientation,
      unit: "mm",
      format: format,
    });

    const pageW = pdf.internal.pageSize.getWidth();
    const pageH = pdf.internal.pageSize.getHeight();
    const margin = 8; // mm

    // 1. CABECERA INSTITUCIONAL IDESA
    const headerH = 17; // mm
    const headerY = margin;

    // Logo IDESA
    if (this.printSettings.includeLogo) {
      try {
        const logoImg = await this.#getLogoImage();
        if (logoImg) {
          pdf.addImage(logoImg, "PNG", margin, headerY, 26, 8.5);
        }
      } catch (e) {
        console.warn("Logo no disponible para PDF:", e);
      }
    }

    // Título y subtítulo
    const titleX = this.printSettings.includeLogo ? margin + 29 : margin;
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(14);
    pdf.setTextColor(104, 2, 5); // Borravino IDESA #680205
    pdf.text(this.printSettings.title, titleX, headerY + 5);

    if (this.printSettings.subtitle) {
      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(8.5);
      pdf.setTextColor(70, 70, 70);
      pdf.text(this.printSettings.subtitle, titleX, headerY + 9.5);
    }

    // Fecha a la derecha
    if (this.printSettings.includeDate) {
      const now = new Date();
      const dateStr = now.toLocaleDateString("es-AR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      }) + " " + now.toTimeString().slice(0, 5) + " hs";
      pdf.setFontSize(7.5);
      pdf.setTextColor(100, 100, 100);
      pdf.text(dateStr, pageW - margin, headerY + 5, { align: "right" });
    }

    // Línea divisoria elegante
    pdf.setDrawColor(104, 2, 5);
    pdf.setLineWidth(0.4);
    pdf.line(margin, headerY + 12, pageW - margin, headerY + 12);

    // 2. DISPOSICIÓN PRINCIPAL: MAPA + LEYENDA (Llenado completo sin franjas blancas)
    const contentY = headerY + 14;
    const footerH = 7;
    const availableH = pageH - contentY - margin - footerH;
    const availableW = pageW - margin * 2;

    const capasActivas = this.#getActiveLayersWithLegends();
    const showLegends = this.printSettings.includeLegends && capasActivas.length > 0;

    let mapX = margin;
    let mapY = contentY;
    let mapW = availableW;
    let mapH = availableH;

    let legendX = 0;
    let legendY = 0;
    let legendW = 0;
    let legendH = 0;

    if (orientation === "landscape") {
      // --- HORIZONTAL (Landscape) ---
      if (showLegends) {
        legendW = capasActivas.length >= 6 ? 88 : 75; // mm (más ancho si hay muchas capas para 2 columnas)
        mapW = availableW - legendW - 4;
        mapH = availableH;
        legendX = mapX + mapW + 4;
        legendY = contentY;
        legendH = availableH;
      } else {
        mapW = availableW;
        mapH = availableH;
      }
    } else {
      // --- VERTICAL (Portrait) ---
      if (showLegends) {
        legendH = capasActivas.length >= 6 ? 78 : 65; // mm (bloque inferior de referencias)
        mapW = availableW;
        mapH = availableH - legendH - 4;
        legendX = margin;
        legendY = mapY + mapH + 4;
        legendW = availableW;
      } else {
        mapW = availableW;
        mapH = availableH;
      }
    }

    // Recorte centrado del canvas para que coincida exactamente con la relación (mapW / mapH)
    // ¡Esto elimina al 100% las barras blancas superior/inferior o laterales!
    const targetRatio = mapW / mapH;
    const croppedCanvas = this.#cropCanvasToRatio(canvas, targetRatio);

    const imgData = croppedCanvas.toDataURL("image/jpeg", 0.95);
    pdf.addImage(imgData, "JPEG", mapX, mapY, mapW, mapH);

    // Marco cartográfico
    if (this.printSettings.includeBorder) {
      pdf.setDrawColor(50, 50, 50);
      pdf.setLineWidth(0.35);
      pdf.rect(mapX, mapY, mapW, mapH);
    }

    // Símbolo de norte y escala gráfica
    if (this.printSettings.includeScale) {
      this.#drawNorthSymbol(pdf, mapX + mapW - 14, mapY + 8);
      this.#addScaleTextToPDF(pdf, mapObj, mapX + 4, mapY + mapH - 5);
    }

    // 3. BLOQUE DE REFERENCIAS / LEYENDAS EQUILIBRADO
    if (showLegends) {
      await this.#renderLegendsBlock(
        pdf,
        capasActivas,
        legendX,
        legendY,
        legendW,
        legendH,
        orientation
      );
    }

    // 4. PIE DE PÁGINA (Metadatos y fuente)
    const footerY = pageH - margin;
    pdf.setFontSize(7);
    pdf.setTextColor(110, 110, 110);

    const center = mapObj.getCenter();
    const zoom = mapObj.getZoom();
    const coordStr = `Centro: ${center.lat.toFixed(4)}°, ${center.lng.toFixed(4)}° | Zoom: ${zoom}`;
    pdf.text(coordStr, margin, footerY);

    const attrStr = "Visor de Mapas IDESA - idesa.gob.ar | Datos: IDESA, IGN, Esri";
    pdf.text(attrStr, pageW - margin, footerY, { align: "right" });

    return pdf;
  }

  /**
   * Renderiza el bloque de leyendas en 2 pasadas:
   * 1) Pre-carga paralela de imágenes para medir dimensiones reales.
   * 2) Selección automática de 1 o 2 columnas y escala uniforme para evitar solapamientos o desfasajes.
   * @private
   */
  async #renderLegendsBlock(pdf, capas, x, y, width, height, orientation) {
    // Fondo y borde del recuadro de referencias
    pdf.setFillColor(252, 252, 252);
    pdf.setDrawColor(210, 215, 220);
    pdf.setLineWidth(0.25);
    pdf.roundedRect(x, y, width, height, 1.5, 1.5, "FD");

    // Cabecera del bloque
    pdf.setFillColor(245, 235, 237); // Tinte suave vino
    pdf.rect(x, y, width, 6, "F");
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8);
    pdf.setTextColor(104, 2, 5);
    pdf.text("REFERENCIAS", x + 4, y + 4.2);

    pdf.setDrawColor(210, 215, 220);
    pdf.line(x, y + 6, x + width, y + 6);

    const startY = y + 8.5;
    const maxY = y + height - 3.5;
    const usableH = Math.max(20, maxY - startY);
    const isPortrait = orientation === "portrait";

    // PASADA 1: Pre-cargar en paralelo todas las imágenes de leyenda
    const entries = await Promise.all(
      capas.map(async (c) => {
        const candidates =
          Array.isArray(c.legendCandidates) && c.legendCandidates.length > 0
            ? c.legendCandidates
            : this.#buildWmsLegendCandidates(c.host, c.name, c.legendURL);
        let loaded = null;
        if (candidates.length > 0) {
          loaded = await this.#loadFirstValidLegendImage(candidates.slice(0, 6));
        }
        return { layer: c, candidates, loaded };
      })
    );

    // Determinar si conviene 1 o 2 columnas
    const manyLayers = capas.length >= 6;
    const titleFontSize = manyLayers ? 6.5 : 7.2;
    const titleLineStep = manyLayers ? 2.8 : 3.2;
    const itemGap = manyLayers ? 2.8 : 3.4;

    const estimateSingleColH = () => {
      const w1 = Math.max(20, width - 8);
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(titleFontSize);
      let sum = 0;
      entries.forEach(({ layer, candidates, loaded }) => {
        const lines = pdf.splitTextToSize(layer.titulo || "", w1).slice(0, 2);
        sum += lines.length * titleLineStep + 1.2;
        if (loaded) {
          const w = Math.min(loaded.natW * 0.25, w1);
          sum += w / (loaded.natW / loaded.natH);
        } else if (candidates.length > 0) {
          sum += 3.6;
        } else if (Array.isArray(layer.vectorStyles) && layer.vectorStyles.length > 0) {
          sum += Math.min(3, layer.vectorStyles.length) * 3.4 + 1.0;
        } else {
          sum += 3.4;
        }
        sum += itemGap;
      });
      return sum;
    };

    const numCols = isPortrait || manyLayers || estimateSingleColH() > usableH ? 2 : 1;
    const colWidth = (width - 6) / numCols;
    const maxItemW = Math.max(18, colWidth - 5);

    // PASADA 2: Calcular factor de escala uniforme si el conjunto supera la capacidad total
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(titleFontSize);
    let totalTitleGapH = 0;
    let totalImgNaturalH = 0;

    entries.forEach(({ layer, candidates, loaded }) => {
      const lines = pdf.splitTextToSize(layer.titulo || "", maxItemW).slice(0, 2);
      totalTitleGapH += lines.length * titleLineStep + 1.2 + itemGap;
      if (loaded) {
        const w = Math.min(loaded.natW * 0.25, maxItemW);
        totalImgNaturalH += w / (loaded.natW / loaded.natH);
      } else if (candidates.length > 0) {
        totalTitleGapH += 3.6;
      } else if (Array.isArray(layer.vectorStyles) && layer.vectorStyles.length > 0) {
        totalTitleGapH += Math.min(3, layer.vectorStyles.length) * 3.4 + 1.0;
      } else {
        totalTitleGapH += 3.4;
      }
    });

    const totalCapacity = numCols * usableH * 0.93;
    let globalScale = 1.0;
    if (totalImgNaturalH > 0 && totalTitleGapH + totalImgNaturalH > totalCapacity) {
      const availableForImgs = Math.max(totalImgNaturalH * 0.35, totalCapacity - totalTitleGapH);
      globalScale = Math.max(0.42, Math.min(1.0, availableForImgs / totalImgNaturalH));
    }

    // PASADA 3: Dibujar cada capa equilibrando columnas (siempre columna más corta primero)
    const colY = new Array(numCols).fill(startY);
    let omittedCount = 0;

    for (let i = 0; i < entries.length; i++) {
      const { layer: c, candidates, loaded } = entries[i];

      const colIndex = numCols === 2 ? (colY[0] <= colY[1] ? 0 : 1) : 0;
      const colX = x + 3 + colIndex * colWidth;

      if (colY[colIndex] + 7 > maxY) {
        omittedCount++;
        continue;
      }

      // Título de la capa (recordar que pdf.text usa baseline y dibuja hacia arriba)
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(titleFontSize);
      pdf.setTextColor(40, 40, 40);
      const splitTitles = pdf.splitTextToSize(c.titulo || "", maxItemW).slice(0, 2);
      for (const line of splitTitles) {
        if (colY[colIndex] + titleLineStep <= maxY) {
          pdf.text(line, colX + 2.5, colY[colIndex] + 2.2);
          colY[colIndex] += titleLineStep;
        }
      }
      colY[colIndex] += 1.0;

      if (loaded) {
        const remainingImgH = Math.max(6, maxY - colY[colIndex] - 1.5);
        const allowSplit = numCols === 1;
        const drawnH = this.#drawLoadedLegendImage(
          pdf,
          loaded,
          colX + 2.5,
          colY[colIndex],
          maxItemW,
          remainingImgH,
          globalScale,
          allowSplit
        );
        colY[colIndex] += Math.max(drawnH + itemGap, 3.5);
      } else if (candidates.length > 0) {
        // Fallback visual si el WMS externo bloquea CORS en GetLegendGraphic
        pdf.setFillColor(104, 2, 5);
        pdf.rect(colX + 2.5, colY[colIndex] + 0.3, 2.6, 2.0, "F");
        pdf.setFont("helvetica", "normal");
        pdf.setFontSize(5.8);
        pdf.setTextColor(110, 110, 110);
        pdf.text("Capa WMS", colX + 6.5, colY[colIndex] + 2.0);
        colY[colIndex] += 3.2 + itemGap;
      } else if (Array.isArray(c.vectorStyles) && c.vectorStyles.length > 0) {
        for (const vst of c.vectorStyles.slice(0, 3)) {
          if (colY[colIndex] + 3.4 > maxY) break;
          const [sr, sg, sb] = this.#hexToRgbArray(vst.color || "#3388ff");
          const [fr, fg, fb] = this.#hexToRgbArray(vst.fillColor || vst.color || "#3388ff");

          if (vst.kind === "line") {
            pdf.setDrawColor(sr, sg, sb);
            pdf.setLineWidth(0.7);
            pdf.line(colX + 2.5, colY[colIndex] + 1.2, colX + 8.0, colY[colIndex] + 1.2);
          } else if (vst.kind === "point") {
            pdf.setFillColor(fr, fg, fb);
            pdf.setDrawColor(sr, sg, sb);
            pdf.setLineWidth(0.25);
            pdf.circle(colX + 5.0, colY[colIndex] + 1.1, 1.15, "FD");
          } else {
            pdf.setFillColor(fr, fg, fb);
            pdf.setDrawColor(sr, sg, sb);
            pdf.setLineWidth(0.3);
            pdf.rect(colX + 2.5, colY[colIndex] + 0.1, 4.5, 2.4, "FD");
          }

          pdf.setFont("helvetica", "normal");
          pdf.setFontSize(6.0);
          pdf.setTextColor(80, 80, 80);
          pdf.text(vst.label || "Vector", colX + 9.5, colY[colIndex] + 2.1);
          colY[colIndex] += 3.4;
        }
        colY[colIndex] += itemGap;
      } else {
        pdf.setFillColor(104, 2, 5);
        pdf.circle(colX + 4.0, colY[colIndex] + 1.1, 1.0, "F");
        colY[colIndex] += 3.2 + itemGap;
      }
    }

    if (omittedCount > 0) {
      pdf.setFont("helvetica", "italic");
      pdf.setFontSize(6.0);
      pdf.setTextColor(120, 120, 120);
      pdf.text(`+ ${omittedCount} capa(s) adicional(es) por espacio`, x + width - 3, y + height - 1.5, {
        align: "right",
      });
    }
  }

  /**
   * Obtiene la imagen del logo oficial de IDESA en memoria.
   * @private
   */
  async #getLogoImage() {
    if (this.logoCache) return this.logoCache;
    return new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        this.logoCache = img;
        resolve(img);
      };
      img.onerror = () => resolve(null);
      img.src = "src/styles/images/logoIDESAok-300x99.png";
    });
  }

  /**
   * Convierte color hexadecimal (#RRGGBB o #RGB) a arreglo [r, g, b].
   * @private
   */
  #hexToRgbArray(hex) {
    if (!hex || typeof hex !== "string") return [51, 136, 255];
    let clean = hex.trim().replace("#", "");
    if (clean.length === 3) {
      clean = clean[0] + clean[0] + clean[1] + clean[1] + clean[2] + clean[2];
    }
    if (!/^[0-9a-f]{6}$/i.test(clean)) return [51, 136, 255];
    return [
      parseInt(clean.slice(0, 2), 16),
      parseInt(clean.slice(2, 4), 16),
      parseInt(clean.slice(4, 6), 16),
    ];
  }

  /**
   * Construye URLs candidatas limpias para GetLegendGraphic de WMS (catálogo y WMS agregados).
   * @private
   */
  #buildWmsLegendCandidates(rawHost, layerName, rawLegendUrl) {
    const candidates = [];
    const pushUrl = (u) => {
      if (!u || typeof u !== "string") return;
      const clean = u.trim();
      if (clean.startsWith("http") && !clean.includes("/wms/ows") && !candidates.includes(clean)) {
        candidates.push(clean);
      }
    };

    if (rawLegendUrl) {
      const cleaned = rawLegendUrl
        .replace(/forceLabels:off/g, "forceLabels:on")
        .replace(/forceTitles:off/g, "forceTitles:on");
      pushUrl(cleaned);
    }

    if (rawHost && layerName) {
      let host = rawHost.trim().replace(/\/+$/, "");
      if (host.endsWith("/wms/ows")) {
        host = host.replace(/\/wms\/ows$/, "/wms");
      } else if (!/\/(wms|ows)(\?|$)/i.test(host) && !host.includes("?")) {
        host = `${host}/wms`;
      }
      const sep = host.includes("?") ? "&" : "?";
      const cleanLayer = layerName.trim();

      pushUrl(
        `${host}${sep}service=WMS&request=GetLegendGraphic&format=image%2Fpng&version=1.1.1&layer=${encodeURIComponent(cleanLayer)}&transparent=true&scale=1&LEGEND_OPTIONS=fontAntiAliasing:true;dpi:100;fontName:verdana;hideEmptyRules:false;labelMargin:3;forceLabels:on;forceTitles:off;`
      );
      pushUrl(
        `${host}${sep}service=WMS&request=GetLegendGraphic&format=image/png&version=1.1.1&layer=${encodeURIComponent(cleanLayer)}&transparent=true`
      );
      pushUrl(
        `${host}${sep}service=WMS&request=GetLegendGraphic&format=image/png&version=1.3.0&layer=${encodeURIComponent(cleanLayer)}&transparent=true`
      );
    }

    return candidates;
  }

  /**
   * Extrae simbología vectorial (tipo de geometría y colores) de capas agregadas (KML, GeoJSON, SHP, GPX).
   * @private
   */
  #extractVectorLegendStyles(groupId, geojsonData) {
    const stylesMap = new Map();
    const registerLayer = (sl) => {
      if (!sl) return;
      if (typeof sl.getLatLng === "function" && typeof sl.getRadius !== "function") {
        stylesMap.set("point", { kind: "point", color: "#2b7cff", fillColor: "#2b7cff", label: "Puntos" });
      } else if (typeof sl.getRadius === "function" || sl.type === "circlemarker" || sl.type === "circle") {
        const c = (sl.options && sl.options.color) || "#3388ff";
        const fc = (sl.options && sl.options.fillColor) || c;
        stylesMap.set(`point_${c}_${fc}`, { kind: "point", color: c, fillColor: fc, label: "Puntos" });
      } else if (
        sl.type === "polyline" ||
        (typeof L !== "undefined" && sl instanceof L.Polyline && !(sl instanceof L.Polygon))
      ) {
        const c = (sl.options && sl.options.color) || "#3388ff";
        stylesMap.set(`line_${c}`, { kind: "line", color: c, label: "Líneas" });
      } else if (typeof sl.setStyle === "function") {
        const c = (sl.options && sl.options.color) || "#3388ff";
        const fc = (sl.options && sl.options.fillColor) || c;
        stylesMap.set(`poly_${c}_${fc}`, { kind: "polygon", color: c, fillColor: fc, label: "Polígonos" });
      }
      if (typeof sl.eachLayer === "function") {
        sl.eachLayer((child) => registerLayer(child));
      }
    };

    if (typeof mapa !== "undefined" && mapa) {
      if (mapa.groupLayers && Array.isArray(mapa.groupLayers[groupId])) {
        mapa.groupLayers[groupId].forEach((subName) => {
          if (typeof mapa.getEditableLayer === "function") {
            registerLayer(mapa.getEditableLayer(subName, true));
          }
        });
      }
      if (mapa.editableLayers) {
        Object.values(mapa.editableLayers).forEach((arr) => {
          if (Array.isArray(arr)) {
            arr.forEach((lyr) => {
              if (lyr && (lyr.id === groupId || lyr.name === groupId)) {
                registerLayer(lyr);
              }
            });
          }
        });
      }
    }

    if (stylesMap.size === 0 && geojsonData && Array.isArray(geojsonData.features)) {
      geojsonData.features.forEach((f) => {
        const gt = ((f.geometry && f.geometry.type) || "").toLowerCase();
        const st = (f.properties && f.properties.styles) || {};
        if (gt.includes("point")) {
          stylesMap.set("point", { kind: "point", color: st.color || "#2b7cff", fillColor: st.fillColor || st.color || "#2b7cff", label: "Puntos" });
        } else if (gt.includes("line")) {
          stylesMap.set("line", { kind: "line", color: st.color || "#3388ff", label: "Líneas" });
        } else if (gt.includes("polygon")) {
          stylesMap.set("polygon", { kind: "polygon", color: st.color || "#3388ff", fillColor: st.fillColor || st.color || "#3388ff", label: "Polígonos" });
        }
      });
    }

    if (stylesMap.size === 0) {
      stylesMap.set("default", { kind: "polygon", color: "#3388ff", fillColor: "#3388ff", label: "Vector" });
    }

    return Array.from(stylesMap.values());
  }

  /**
   * Obtiene las capas activas con sus metadatos de leyenda (catálogo, WMS agregados y archivos KML/vectoriales).
   * @private
   */
  #getActiveLayersWithLegends() {
    const list = [];
    try {
      if (typeof gestorMenu !== "undefined" && gestorMenu.getActiveLayersWithoutBasemap) {
        const catalogLayers = gestorMenu.getActiveLayersWithoutBasemap();
        catalogLayers.forEach((l) => {
          const name = l.name || l.nombre || "Capa";
          const host = l.host || null;
          const legendURL = l.legendURL || null;
          list.push({
            name: name,
            titulo: l.titulo || l.name || "Capa activa",
            host: host,
            legendURL: legendURL,
            legendCandidates: this.#buildWmsLegendCandidates(host, name, legendURL),
          });
        });
      }

      // Añadir capas agregadas por el usuario (WMS externos, KML, GeoJSON, SHP, GPX, geoprocesos, dibujos)
      const userAdded = typeof addedLayers !== "undefined" && Array.isArray(addedLayers) ? addedLayers : [];
      userAdded.forEach((lyr) => {
        if (!lyr || !lyr.isActive) return;

        if (lyr.type === "WMS") {
          const meta = lyr.layer || {};
          const name = lyr.name || meta.name || lyr.file_name;
          const titulo = meta.title || lyr.name || "WMS externo";
          const host = meta.host || null;
          const legendURL = meta.legend || null;

          let candidates = [];
          if (
            window.activeLayersOrderInstance &&
            typeof window.activeLayersOrderInstance.getLayerLegendCandidates === "function"
          ) {
            candidates = window.activeLayersOrderInstance.getLayerLegendCandidates(name);
          }
          if (!candidates || candidates.length === 0) {
            candidates = this.#buildWmsLegendCandidates(host, name, legendURL);
          } else {
            // Priorizar candidatos construidos desde el host/legend real del WMS agregado
            const direct = this.#buildWmsLegendCandidates(host, name, legendURL);
            candidates = [...direct, ...candidates.filter((u) => !direct.includes(u))];
          }

          if (!list.some((item) => item.name === name)) {
            list.push({
              name: name,
              titulo: titulo,
              host: host,
              legendURL: legendURL,
              legendCandidates: candidates,
            });
          }
        } else {
          const name = lyr.id || lyr.name;
          const titulo = lyr.name || lyr.file_name || lyr.id || "Capa agregada";
          if (!list.some((item) => item.name === name || item.titulo === titulo)) {
            list.push({
              name: name,
              titulo: titulo,
              host: null,
              legendURL: null,
              vectorStyles: this.#extractVectorLegendStyles(lyr.id || name, lyr.layer),
            });
          }
        }
      });

      // Fallback para overlays activos en window.overlayMaps no incluidos aún
      if (typeof overlayMaps !== "undefined" && overlayMaps) {
        const baseList =
          typeof gestorMenu !== "undefined" && Array.isArray(gestorMenu.availableBaseLayers)
            ? gestorMenu.availableBaseLayers
            : [];
        Object.keys(overlayMaps).forEach((k) => {
          if (!k || baseList.includes(k) || list.some((item) => item.name === k)) return;
          const oLyr = overlayMaps[k];
          const host =
            (oLyr && oLyr._source && oLyr._source._url) ||
            (oLyr && oLyr._url) ||
            null;
          const titulo =
            (oLyr && oLyr._source && oLyr._source.options && oLyr._source.options.title) || k;
          list.push({
            name: k,
            titulo: titulo,
            host: host,
            legendURL: null,
            legendCandidates: this.#buildWmsLegendCandidates(host, k, null),
          });
        });
      }

      // Respetar el orden configurado por el usuario en Capas Activas si está disponible
      if (
        window.activeLayersOrderInstance &&
        Array.isArray(window.activeLayersOrderInstance.activeOrder) &&
        window.activeLayersOrderInstance.activeOrder.length > 0
      ) {
        const order = window.activeLayersOrderInstance.activeOrder;
        list.sort((a, b) => {
          const ia = order.indexOf(a.name);
          const ib = order.indexOf(b.name);
          if (ia === -1 && ib === -1) return 0;
          if (ia === -1) return 1;
          if (ib === -1) return -1;
          return ia - ib;
        });
      }
    } catch (e) {
      console.warn("Error recopilando capas activas:", e);
    }

    return list.length > 0 ? list : [{ titulo: "Sin capas activas", host: null }];
  }

  /**
   * Divide una imagen de leyenda muy alta en 2 columnas paralelas cortando en una fila en blanco
   * para maximizar la legibilidad sin cortar categorías a la mitad.
   * @private
   */
  #splitTallLegendToColumns(img) {
    try {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      if (!w || !h || h < 60) return null;

      const srcCanvas = document.createElement("canvas");
      srcCanvas.width = w;
      srcCanvas.height = h;
      const sctx = srcCanvas.getContext("2d");
      sctx.drawImage(img, 0, 0);

      const imgData = sctx.getImageData(0, 0, w, h).data;
      const isBlankRow = (row) => {
        const rowOffset = row * w * 4;
        for (let x = 0; x < w; x += 2) {
          const idx = rowOffset + x * 4;
          const a = imgData[idx + 3];
          if (a >= 25) {
            const r = imgData[idx];
            const g = imgData[idx + 1];
            const b = imgData[idx + 2];
            if (r < 245 || g < 245 || b < 245) {
              return false;
            }
          }
        }
        return true;
      };

      const mid = Math.floor(h / 2);
      const minR = Math.floor(h * 0.35);
      const maxR = Math.floor(h * 0.65);
      let splitY = -1;

      for (let offset = 0; offset <= maxR - minR; offset++) {
        if (mid + offset <= maxR && isBlankRow(mid + offset)) {
          splitY = mid + offset;
          break;
        }
        if (mid - offset >= minR && isBlankRow(mid - offset)) {
          splitY = mid - offset;
          break;
        }
      }

      if (splitY <= 0) {
        splitY = mid;
      }

      const gap = 12;
      const topH = splitY;
      const botH = h - splitY;
      const outCanvas = document.createElement("canvas");
      outCanvas.width = w * 2 + gap;
      outCanvas.height = Math.max(topH, botH);
      const octx = outCanvas.getContext("2d");
      octx.fillStyle = "#ffffff";
      octx.fillRect(0, 0, outCanvas.width, outCanvas.height);
      octx.drawImage(srcCanvas, 0, 0, w, topH, 0, 0, w, topH);
      octx.drawImage(srcCanvas, 0, splitY, w, botH, w + gap, 0, w, botH);
      return outCanvas;
    } catch (e) {
      return null;
    }
  }

  /**
   * Carga secuencialmente una lista de URLs candidatas de GetLegendGraphic hasta obtener una válida (>1x1 px).
   * @private
   */
  async #loadFirstValidLegendImage(candidates) {
    for (const url of candidates) {
      const loaded = await new Promise((resolve) => {
        if (!url) return resolve(null);
        const img = new Image();
        img.crossOrigin = "anonymous";
        const timer = setTimeout(() => resolve(null), 4000);
        img.onload = () => {
          clearTimeout(timer);
          const natW = img.naturalWidth || img.width;
          const natH = img.naturalHeight || img.height;
          if (natW <= 1 && natH <= 1) return resolve(null);
          resolve({ img, natW, natH });
        };
        img.onerror = () => {
          clearTimeout(timer);
          resolve(null);
        };
        img.src = url;
      });
      if (loaded) return loaded;
    }
    return null;
  }

  /**
   * Dibuja una imagen de leyenda ya cargada respetando escala global, ancho máximo y alto disponible.
   * @private
   */
  #drawLoadedLegendImage(pdf, loaded, x, y, maxWidth, maxHeight, globalScale = 1.0, allowSplit = false) {
    try {
      const { img, natW, natH } = loaded;
      const safeMaxH = Math.max(6, maxHeight);
      const safeMaxW = Math.max(18, maxWidth);

      const aspect1 = natW / natH;
      let finalW = Math.min(natW * 0.25 * globalScale, safeMaxW);
      let finalH = finalW / aspect1;
      let sourceToDraw = img;

      if (finalH > safeMaxH) {
        if (allowSplit && natH > natW * 1.4) {
          const scale1 = Math.min(safeMaxW / natW, safeMaxH / natH);
          const scale2 = Math.min(safeMaxW / (natW * 2 + 12), safeMaxH / (natH * 0.55));
          if (scale2 > scale1 * 1.15) {
            const splitCanvas = this.#splitTallLegendToColumns(img);
            if (splitCanvas) {
              const sAspect = splitCanvas.width / splitCanvas.height;
              finalW = Math.min(splitCanvas.width * 0.25 * globalScale, safeMaxW);
              finalH = finalW / sAspect;
              if (finalH > safeMaxH) {
                finalH = safeMaxH;
                finalW = finalH * sAspect;
              }
              sourceToDraw = splitCanvas;
            }
          }
        }
        if (finalH > safeMaxH) {
          finalH = safeMaxH;
          finalW = finalH * aspect1;
        }
      }

      if (sourceToDraw instanceof HTMLCanvasElement) {
        pdf.addImage(sourceToDraw.toDataURL("image/png"), "PNG", x, y, finalW, finalH);
      } else {
        pdf.addImage(sourceToDraw, "PNG", x, y, finalW, finalH);
      }
      return finalH;
    } catch (e) {
      return 0;
    }
  }

  /**
   * Dibuja símbolo de norte estilizado.
   * @private
   */
  #drawNorthSymbol(pdf, x, y) {
    try {
      const size = 6;
      pdf.setLineWidth(0.3);
      pdf.setDrawColor(40, 40, 40);

      // Triángulo izquierdo relleno negro
      pdf.setFillColor(40, 40, 40);
      pdf.triangle(x + size / 2, y, x, y + size * 1.6, x + size / 2, y + size * 1.3, "FD");

      // Triángulo derecho blanco
      pdf.setFillColor(255, 255, 255);
      pdf.triangle(x + size / 2, y, x + size, y + size * 1.6, x + size / 2, y + size * 1.3, "FD");

      // Letra N
      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(8);
      pdf.setTextColor(40, 40, 40);
      pdf.text("N", x + size / 2 - 1.2, y + size * 1.6 + 3.2);
    } catch (e) {
      pdf.text("N↑", x, y + 5);
    }
  }

  /**
   * Calcula y dibuja la escala numérica y gráfica.
   * @private
   */
  #addScaleTextToPDF(pdf, mapObj, x, y) {
    try {
      if (!mapObj || typeof mapObj.getZoom !== "function") return;
      const zoom = mapObj.getZoom();
      const center = mapObj.getCenter();
      const resolution =
        (156543.03392804097 * Math.cos((center.lat * Math.PI) / 180)) / Math.pow(2, zoom);

      const standardDistances = [
        1, 2, 5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000,
        25000, 50000, 100000, 200000, 500000,
      ];
      const maxBarWidthMm = 35;
      const pixelSizeMm = 0.16;
      const pixelsPerMm = 1 / pixelSizeMm;

      let bestDistance = standardDistances[0];
      for (const d of standardDistances) {
        if (d <= maxBarWidthMm * resolution * pixelsPerMm) {
          bestDistance = d;
        } else {
          break;
        }
      }

      const barWidthMm = Math.min((bestDistance / resolution) * pixelSizeMm, maxBarWidthMm);
      const isKm = bestDistance >= 1000;
      const displayDistance = isKm ? bestDistance / 1000 : bestDistance;
      const unit = isKm ? "km" : "m";

      // Fondo semitransparente para legibilidad sobre el mapa
      pdf.setFillColor(255, 255, 255);
      pdf.rect(x - 1, y - 5, barWidthMm + 14, 8, "F");

      // Barra de escala blanco/negro
      const barH = 2.2;
      pdf.setLineWidth(0.3);
      pdf.setDrawColor(0, 0, 0);
      pdf.rect(x, y - 2, barWidthMm, barH, "D");

      pdf.setFillColor(0, 0, 0);
      pdf.rect(x, y - 2, barWidthMm / 2, barH, "F");

      pdf.setFontSize(6.5);
      pdf.setTextColor(30, 30, 30);
      pdf.text("0", x - 1, y + 2.5);
      pdf.text(`${displayDistance} ${unit}`, x + barWidthMm - 2, y + 2.5);
    } catch (e) {
      console.warn("Error dibujando escala:", e);
    }
  }

  /**
   * Genera nombre de archivo sanitizado.
   * @private
   */
  #generateFilename() {
    const now = new Date();
    const fecha = now
      .toLocaleDateString("es-AR", { year: "numeric", month: "2-digit", day: "2-digit" })
      .replace(/\//g, "-");
    const hora = now.toTimeString().slice(0, 5).replace(":", "-");
    const safeTitle = (this.printSettings.title || "mapa_idesa")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "_")
      .replace(/_+/g, "_")
      .slice(0, 25);
    return `${safeTitle}_${fecha}_${hora}.pdf`;
  }

  /**
   * Escapa caracteres HTML.
   * @private
   */
  #escapeHtml(str) {
    if (!str) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  /**
   * Limpia recursos al destruir el componente.
   */
  destroy() {
    this.closeModal();
    this.handlers.forEach(({ el, type, fn }) => {
      try {
        if (el && typeof el.removeEventListener === "function") {
          el.removeEventListener(type, fn);
        }
      } catch (e) {}
    });
    this.handlers = [];
    if (this.elem && this.elem.parentNode) {
      this.elem.parentNode.removeChild(this.elem);
    }
    this.elem = null;
  }
}

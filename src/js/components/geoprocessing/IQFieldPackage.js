"use strict";

/**
 * Empaquetador ZIP en memoria (método Store - sin compresión externa).
 * Genera archivos .zip 100% compatibles con QGIS, QField, Windows, Linux, Android y macOS.
 */
class MiniZip {
  constructor() {
    this.files = [];
  }

  addFile(filename, content) {
    let data;
    if (typeof content === "string") {
      data = new TextEncoder().encode(content);
    } else if (content instanceof ArrayBuffer) {
      data = new Uint8Array(content);
    } else if (content instanceof Uint8Array) {
      data = content;
    } else {
      data = new TextEncoder().encode(String(content));
    }
    this.files.push({ name: filename, data: data });
  }

  generateBlob() {
    if (!MiniZip.crcTable) {
      const table = new Uint32Array(256);
      for (let i = 0; i < 256; i++) {
        let c = i;
        for (let k = 0; k < 8; k++) {
          c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
        }
        table[i] = c >>> 0;
      }
      MiniZip.crcTable = table;
    }

    const calcCrc32 = (uint8) => {
      let crc = 0xffffffff;
      const t = MiniZip.crcTable;
      for (let i = 0; i < uint8.length; i++) {
        crc = t[(crc ^ uint8[i]) & 0xff] ^ (crc >>> 8);
      }
      return (crc ^ 0xffffffff) >>> 0;
    };

    const parts = [];
    const centralEntries = [];
    let offset = 0;

    const now = new Date();
    const dosTime = ((now.getHours() << 11) | (now.getMinutes() << 5) | (Math.floor(now.getSeconds() / 2))) & 0xffff;
    const dosDate = (((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()) & 0xffff;

    for (const f of this.files) {
      const nameBytes = new TextEncoder().encode(f.name);
      const crc = calcCrc32(f.data);
      const size = f.data.length;

      const localHeader = new Uint8Array(30 + nameBytes.length);
      const view = new DataView(localHeader.buffer);

      view.setUint32(0, 0x04034b50, true);
      view.setUint16(4, 20, true);
      view.setUint16(6, 0x0800, true); // UTF-8
      view.setUint16(8, 0, true);      // Store (0)
      view.setUint16(10, dosTime, true);
      view.setUint16(12, dosDate, true);
      view.setUint32(14, crc, true);
      view.setUint32(18, size, true);
      view.setUint32(22, size, true);
      view.setUint16(26, nameBytes.length, true);
      view.setUint16(28, 0, true);
      localHeader.set(nameBytes, 30);

      parts.push(localHeader);
      parts.push(f.data);

      centralEntries.push({
        nameBytes,
        crc,
        size,
        offset,
        dosTime,
        dosDate,
      });

      offset += localHeader.length + f.data.length;
    }

    const centralStartOffset = offset;
    let centralDirSize = 0;

    for (const ce of centralEntries) {
      const cdHeader = new Uint8Array(46 + ce.nameBytes.length);
      const view = new DataView(cdHeader.buffer);

      view.setUint32(0, 0x02014b50, true);
      view.setUint16(4, 20, true);
      view.setUint16(6, 20, true);
      view.setUint16(8, 0x0800, true);
      view.setUint16(10, 0, true);
      view.setUint16(12, ce.dosTime, true);
      view.setUint16(14, ce.dosDate, true);
      view.setUint32(16, ce.crc, true);
      view.setUint32(20, ce.size, true);
      view.setUint32(24, ce.size, true);
      view.setUint16(28, ce.nameBytes.length, true);
      view.setUint16(30, 0, true);
      view.setUint16(32, 0, true);
      view.setUint16(34, 0, true);
      view.setUint16(36, 0, true);
      view.setUint32(38, 0, true);
      view.setUint32(42, ce.offset, true);
      cdHeader.set(ce.nameBytes, 46);

      parts.push(cdHeader);
      centralDirSize += cdHeader.length;
    }

    const eocd = new Uint8Array(22);
    const eocdView = new DataView(eocd.buffer);
    eocdView.setUint32(0, 0x06054b50, true);
    eocdView.setUint16(4, 0, true);
    eocdView.setUint16(6, 0, true);
    eocdView.setUint16(8, centralEntries.length, true);
    eocdView.setUint16(10, centralEntries.length, true);
    eocdView.setUint32(12, centralDirSize, true);
    eocdView.setUint32(16, centralStartOffset, true);
    eocdView.setUint16(20, 0, true);

    parts.push(eocd);

    return new Blob(parts, { type: "application/zip" });
  }
}

/**
 * IQFieldPackage: Geoproceso para recortar múltiples capas activas del visor
 * y empaquetarlas en formato listo para QField / QGIS con sus estilos.
 */
class IQFieldPackage {
  constructor() {
    this.name = "Paquete para QField / Campo";
    this.namePrefix = "qfield_";
    this.currentDrawHandler = null;
    // Límite máximo de área en hectáreas (25.000 ha = 250 km²)
    this.MAX_AREA_HA = 25000;
    this.lastCalculatedAreaHa = 0;
    this.isAreaValid = false;
  }

  getFields() {
    return [
      {
        name: "Dibujar Polígono",
        element: "button",
        id: "drawQFieldPolygonBtn",
        onclick: () => this.drawPolygon(),
      },
      {
        name: "Dibujar Rectángulo",
        element: "button",
        id: "drawQFieldRectangleBtn",
        onclick: () => this.drawRectangle(),
      },
    ];
  }

  drawPolygon() {
    if (typeof L === "undefined" || !L.Draw || !L.Draw.Polygon) {
      new UserMessage("Herramienta de dibujo no disponible.", true, "error");
      return;
    }
    this.clearPreviousSelection();
    const drawPolygon = new L.Draw.Polygon(mapa, {
      shapeOptions: {
        color: "#1e88e5",
        fillColor: "#1e88e5",
        fillOpacity: 0.2,
        weight: 3,
      },
    });
    this.currentDrawHandler = drawPolygon;
    isSelectionDrawingActive = true;
    $("#drawQFieldPolygonBtn").addClass("ag-btn-disabled");
    $("#drawQFieldRectangleBtn").addClass("ag-btn-disabled");

    $("#msgQFieldStatus")
      .html(
        "Haga clic en el mapa para trazar los vértices del área de campo. Cierre con <b>doble clic</b> o clic en el primer punto." +
        " <button id='btnFinishQFieldPoly' type='button' class='btn btn-xs btn-primary' style='margin-left:8px;padding:2px 8px;font-size:11px;'>Cerrar forma</button>" +
        " <button id='btnCancelQFieldDraw' type='button' class='btn btn-xs btn-default' style='margin-left:4px;padding:2px 8px;font-size:11px;'>Cancelar</button>" +
        " <button id='btnToggleMinimizeDraw' type='button' class='btn btn-xs btn-warning' style='margin-left:4px;padding:2px 8px;font-size:11px;' title='Plegar ventana para ver todo el mapa'><i class='fa fa-minus'></i> Plegar ventana</button>"
      )
      .removeClass("hidden")
      .css("color", "#333");

    $("#btnToggleMinimizeDraw").off("click").on("click", (e) => {
      e.preventDefault();
      $("#btnminimize-icon-modalfile").trigger("click");
    });

    $("#btnFinishQFieldPoly").off("click").on("click", (e) => {
      e.preventDefault();
      if (this.currentDrawHandler && typeof this.currentDrawHandler.completeShape === "function") {
        this.currentDrawHandler.completeShape();
      }
    });

    $("#btnCancelQFieldDraw").off("click").on("click", (e) => {
      e.preventDefault();
      this.cancelDrawing();
    });

    const onMapDblClick = (e) => {
      if (this.currentDrawHandler && typeof this.currentDrawHandler.completeShape === "function") {
        if (this.currentDrawHandler._markers && this.currentDrawHandler._markers.length >= 3) {
          if (e && e.originalEvent) {
            L.DomEvent.stopPropagation(e.originalEvent);
          }
          this.currentDrawHandler.completeShape();
        }
      }
    };
    mapa.on("dblclick", onMapDblClick);

    const onDrawFinished = () => {
      mapa.off("dblclick", onMapDblClick);
      mapa.off("draw:created", onDrawFinished);
      mapa.off("draw:drawstop", onDrawFinished);
      isSelectionDrawingActive = false;
      $("#drawQFieldPolygonBtn").removeClass("ag-btn-disabled");
      $("#drawQFieldRectangleBtn").removeClass("ag-btn-disabled");
      this.currentDrawHandler = null;
      if ($("#mr").hasClass("is-minimized")) {
        $("#btnminimize-icon-modalfile").trigger("click");
      }
    };

    mapa.once("draw:created", onDrawFinished);
    mapa.once("draw:drawstop", onDrawFinished);

    drawPolygon.enable();
  }

  drawRectangle() {
    if (typeof L === "undefined" || !L.Draw || !L.Draw.Rectangle) {
      new UserMessage("Herramienta de dibujo no disponible.", true, "error");
      return;
    }
    this.clearPreviousSelection();
    const drawRectangle = new L.Draw.Rectangle(mapa, {
      shapeOptions: {
        color: "#1e88e5",
        fillColor: "#1e88e5",
        fillOpacity: 0.2,
        weight: 3,
      },
    });
    this.currentDrawHandler = drawRectangle;
    isSelectionDrawingActive = true;
    $("#drawQFieldPolygonBtn").addClass("ag-btn-disabled");
    $("#drawQFieldRectangleBtn").addClass("ag-btn-disabled");

    $("#msgQFieldStatus")
      .html(
        "Haga clic y arrastre en el mapa para trazar el área rectangular." +
        " <button id='btnCancelQFieldDraw' type='button' class='btn btn-xs btn-default' style='margin-left:8px;padding:2px 8px;font-size:11px;'>Cancelar</button>" +
        " <button id='btnToggleMinimizeDrawRect' type='button' class='btn btn-xs btn-warning' style='margin-left:4px;padding:2px 8px;font-size:11px;' title='Plegar ventana para ver todo el mapa'><i class='fa fa-minus'></i> Plegar ventana</button>"
      )
      .removeClass("hidden")
      .css("color", "#333");

    $("#btnToggleMinimizeDrawRect").off("click").on("click", (e) => {
      e.preventDefault();
      $("#btnminimize-icon-modalfile").trigger("click");
    });

    $("#btnCancelQFieldDraw").off("click").on("click", (e) => {
      e.preventDefault();
      this.cancelDrawing();
    });

    const onDrawFinished = () => {
      mapa.off("draw:created", onDrawFinished);
      mapa.off("draw:drawstop", onDrawFinished);
      isSelectionDrawingActive = false;
      $("#drawQFieldPolygonBtn").removeClass("ag-btn-disabled");
      $("#drawQFieldRectangleBtn").removeClass("ag-btn-disabled");
      this.currentDrawHandler = null;
      if ($("#mr").hasClass("is-minimized")) {
        $("#btnminimize-icon-modalfile").trigger("click");
      }
    };

    mapa.once("draw:created", onDrawFinished);
    mapa.once("draw:drawstop", onDrawFinished);

    drawRectangle.enable();
  }

  cancelDrawing() {
    if (this.currentDrawHandler && typeof this.currentDrawHandler.disable === "function") {
      try {
        this.currentDrawHandler.disable();
      } catch (e) {}
    }
    this.currentDrawHandler = null;
    isSelectionDrawingActive = false;
    $("#drawQFieldPolygonBtn").removeClass("ag-btn-disabled");
    $("#drawQFieldRectangleBtn").removeClass("ag-btn-disabled");
    if ($("#mr").hasClass("is-minimized")) {
      $("#btnminimize-icon-modalfile").trigger("click");
    }
    $("#msgQFieldStatus")
      .html("Dibujo cancelado. Puede volver a trazar el área de interés.")
      .removeClass("hidden")
      .css("color", "#777");
  }

  clearPreviousSelection() {
    if (this.currentDrawHandler && typeof this.currentDrawHandler.disable === "function") {
      try {
        this.currentDrawHandler.disable();
      } catch (e) {}
    }
    this.currentDrawHandler = null;
    isSelectionDrawingActive = false;
    $("#drawQFieldPolygonBtn").removeClass("ag-btn-disabled");
    $("#drawQFieldRectangleBtn").removeClass("ag-btn-disabled");

    if (typeof drawnItems !== "undefined" && drawnItems && drawnItems._layers) {
      Object.values(drawnItems._layers).forEach((lyr) => {
        if (
          lyr &&
          ((lyr.id && String(lyr.id).includes("selection_")) ||
            (lyr.name && String(lyr.name).includes("selection_")) ||
            (lyr.options && lyr.options.fillColor === "#1e88e5"))
        ) {
          drawnItems.removeLayer(lyr);
        }
      });
    }

    if (mapa && mapa.editableLayers) {
      ["polygon", "rectangle"].forEach((type) => {
        if (mapa.editableLayers[type]) {
          for (let i = mapa.editableLayers[type].length - 1; i >= 0; i--) {
            const lyr = mapa.editableLayers[type][i];
            if (
              lyr &&
              ((lyr.id && String(lyr.id).includes("selection_")) ||
                (lyr.name && String(lyr.name).includes("selection_")) ||
                (lyr.options && lyr.options.fillColor === "#1e88e5"))
            ) {
              if (typeof drawnItems !== "undefined" && drawnItems && drawnItems.hasLayer(lyr)) {
                drawnItems.removeLayer(lyr);
              }
              mapa.editableLayers[type].splice(i, 1);
            }
          }
        }
      });
    }

    this.isAreaValid = false;
    this.lastCalculatedAreaHa = 0;
  }

  cleanupDrawnShape(drawnShape) {
    this.clearPreviousSelection();
    if (drawnShape) {
      if (typeof drawnItems !== "undefined" && drawnItems && drawnItems.hasLayer(drawnShape)) {
        drawnItems.removeLayer(drawnShape);
      }
      if (typeof mapa !== "undefined" && mapa && mapa.hasLayer(drawnShape)) {
        mapa.removeLayer(drawnShape);
      }
    }
  }

  getDrawnShape() {
    let drawn = null;
    if (mapa && mapa.editableLayers) {
      if (mapa.editableLayers.polygon && mapa.editableLayers.polygon.length > 0) {
        drawn = mapa.editableLayers.polygon.find(
          (lyr) => lyr && lyr.id && String(lyr.id).includes("selection_")
        );
        if (!drawn) {
          drawn = mapa.editableLayers.polygon[mapa.editableLayers.polygon.length - 1];
        }
      }
      if (!drawn && mapa.editableLayers.rectangle && mapa.editableLayers.rectangle.length > 0) {
        drawn = mapa.editableLayers.rectangle.find(
          (lyr) => lyr && lyr.id && String(lyr.id).includes("selection_")
        );
        if (!drawn) {
          drawn = mapa.editableLayers.rectangle[mapa.editableLayers.rectangle.length - 1];
        }
      }
    }
    return drawn;
  }

  getClipPolygonTurf(drawnShape) {
    if (!drawnShape) return null;
    try {
      if (typeof drawnShape.toGeoJSON === "function") {
        const gj = drawnShape.toGeoJSON();
        if (gj && gj.geometry && gj.geometry.type === "Polygon") {
          return turf.polygon(gj.geometry.coordinates);
        }
      }
    } catch (e) {}

    let latlngs = null;
    if (typeof drawnShape.getLatLngs === "function") {
      latlngs = drawnShape.getLatLngs();
    } else if (drawnShape._latlngs) {
      latlngs = drawnShape._latlngs;
    }
    while (Array.isArray(latlngs) && latlngs.length > 0 && Array.isArray(latlngs[0])) {
      latlngs = latlngs[0];
    }
    if (!latlngs || latlngs.length < 3) return null;

    const coords = latlngs.map((ll) => [ll.lng, ll.lat]);
    const first = coords[0];
    const last = coords[coords.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      coords.push(first);
    }
    return turf.polygon([coords]);
  }

  getPolygonWkt(drawnShape) {
    if (!drawnShape) return null;
    let latlngs = null;
    if (typeof drawnShape.getLatLngs === "function") {
      latlngs = drawnShape.getLatLngs();
      while (Array.isArray(latlngs) && latlngs.length > 0 && Array.isArray(latlngs[0])) {
        latlngs = latlngs[0];
      }
    } else if (drawnShape._latlngs) {
      latlngs = drawnShape._latlngs;
      while (Array.isArray(latlngs) && latlngs.length > 0 && Array.isArray(latlngs[0])) {
        latlngs = latlngs[0];
      }
    }

    if (!latlngs || latlngs.length < 3) return null;

    const coords = latlngs.map((ll) => [ll.lng, ll.lat]);
    const first = coords[0];
    const last = coords[coords.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      coords.push(first);
    }

    const wktPairs = coords.map((c) => `${c[0]} ${c[1]}`).join(", ");
    return `POLYGON((${wktPairs}))`;
  }

  /**
   * Valida y calcula la superficie del polígono de recorte.
   */
  checkAreaLimit(event) {
    const drawnShape = this.getDrawnShape();
    const statusEl = document.getElementById("msgQFieldStatus");
    const ejecBtn = $("#ejec_gp");

    if (!drawnShape) {
      this.isAreaValid = false;
      ejecBtn.addClass("ag-btn-disabled");
      if (statusEl) {
        statusEl.innerHTML = "Dibuje un polígono o rectángulo sobre el área a recortar.";
        statusEl.style.color = "#333";
      }
      return;
    }

    const clipPoly = this.getClipPolygonTurf(drawnShape);
    if (!clipPoly || typeof turf === "undefined") {
      this.isAreaValid = false;
      ejecBtn.addClass("ag-btn-disabled");
      if (statusEl) {
        statusEl.innerHTML = "Geometría de recorte no válida. Intente trazarla de nuevo.";
        statusEl.style.color = "#d9534f";
      }
      return;
    }

    const areaM2 = turf.area(clipPoly);
    const areaHa = areaM2 / 10000;
    const areaKm2 = areaM2 / 1000000;
    this.lastCalculatedAreaHa = areaHa;

    const formattedHa = areaHa.toLocaleString("es-AR", { maximumFractionDigits: 1 });
    const formattedKm2 = areaKm2.toLocaleString("es-AR", { maximumFractionDigits: 2 });

    if (areaHa > this.MAX_AREA_HA) {
      this.isAreaValid = false;
      ejecBtn.addClass("ag-btn-disabled");
      if (statusEl) {
        statusEl.innerHTML = `⚠️ <b>Área seleccionada: ${formattedHa} ha (${formattedKm2} km²)</b>.<br>` +
          `<span style="color:#c9302c;">Excede el límite máximo seguro de <b>${this.MAX_AREA_HA.toLocaleString("es-AR")} ha</b> (250 km²). ` +
          `Trace un área más acotada para no saturar el servidor ni ralentizar la descarga.</span>`;
        statusEl.style.color = "#c9302c";
      }
    } else {
      this.isAreaValid = true;
      const hasLayersChecked = this.getSelectedLayerNames().length > 0;
      if (hasLayersChecked) {
        ejecBtn.removeClass("ag-btn-disabled");
      } else {
        ejecBtn.addClass("ag-btn-disabled");
      }
      if (statusEl) {
        statusEl.innerHTML = `✅ <b>Área seleccionada: ${formattedHa} ha (${formattedKm2} km²)</b> - Dentro del rango óptimo.`;
        statusEl.style.color = "#3c763d";
      }
    }
  }

  getWfsUrl(wmsHost) {
    if (!wmsHost) return "";
    let url = wmsHost.trim().split("?")[0];
    if (/\/wms\/?$/i.test(url)) {
      return url.replace(/\/wms\/?$/i, "/wfs");
    } else if (/\/ows\/?$/i.test(url)) {
      return url.replace(/\/ows\/?$/i, "/wfs");
    } else if (url.includes("/geoserver/")) {
      return url.replace(/\/geoserver\/.*$/i, "/geoserver/wfs");
    } else {
      return url.replace(/wms/gi, "wfs");
    }
  }

  /**
   * Resuelve el nombre/título humano y limpio de una capa tal como se ve en el visor
   */
  getCleanLayerTitle(layerName) {
    if (!layerName) return "";

    // 1. Intentar con activeLayersOrderInstance (el componente que maneja el orden y nombres de capas activas)
    if (
      typeof window !== "undefined" &&
      window.activeLayersOrderInstance &&
      typeof window.activeLayersOrderInstance._getLayerMeta === "function"
    ) {
      try {
        const meta = window.activeLayersOrderInstance._getLayerMeta(layerName);
        if (meta && meta.title && meta.title !== layerName) {
          return meta.title.trim();
        }
      } catch (e) {}
    }

    // 2. Buscar en gestorMenu.getLayerData()
    if (typeof gestorMenu !== "undefined" && typeof gestorMenu.getLayerData === "function") {
      try {
        const ld = gestorMenu.getLayerData(layerName);
        if (ld && ld.title && ld.title !== layerName) {
          return ld.title.trim();
        }
      } catch (e) {}
    }

    // 3. Buscar en overlayMaps
    if (typeof overlayMaps !== "undefined" && overlayMaps[layerName]) {
      const om = overlayMaps[layerName];
      const opt = om.options || {};
      const t = opt.title || opt.name || om.title || om.name;
      if (t && t !== layerName) return String(t).trim();
    }

    // 4. Buscar en addedLayers
    if (typeof addedLayers !== "undefined" && Array.isArray(addedLayers)) {
      const found = addedLayers.find((l) => l.name === layerName || l.id === layerName);
      if (found) {
        const t = found.title || found.name;
        if (t && t !== layerName) return String(t).trim();
      }
    }

    // 5. Buscar en el sidebar DOM (#sidebar)
    if (typeof document !== "undefined") {
      const sidebar = document.getElementById("sidebar");
      if (sidebar) {
        const cleanTarget = layerName.includes(":") ? layerName.split(":")[1] : layerName;
        const links = sidebar.querySelectorAll("a[nombre], [layername], li.capa");
        for (const el of links) {
          const nom =
            el.getAttribute("nombre") ||
            el.getAttribute("layername") ||
            (el.id ? el.id.replace(/^child-/, "") : "");
          if (nom === layerName || nom === cleanTarget) {
            const span = el.querySelector('span[data-toggle2="tooltip"]');
            if (span && span.innerText.trim()) return span.innerText.trim();
            if (el.innerText && el.innerText.trim()) return el.innerText.trim();
          }
        }
      }
    }

    // 6. Limpieza inteligente del nombre técnico como fallback elegante
    let clean = layerName.includes(":") ? layerName.split(":")[1] : layerName;
    clean = clean.replace(/_[a-f0-9]{12,}/gi, "");
    clean = clean.replace(/_v\d+[a-f0-9]*/gi, "");
    clean = clean.replace(/^(fc|geo|red|v)_/i, "");
    clean = clean.replace(/_/g, " ").trim();
    if (clean.length > 0) {
      return clean.charAt(0).toUpperCase() + clean.slice(1);
    }

    return layerName;
  }

  /**
   * Genera un nombre de archivo limpio, seguro y legible para el GeoJSON a partir del título
   */
  sanitizeFileNameFromTitle(title, fallback) {
    let clean = String(title || fallback || "capa")
      .trim()
      .replace(/[\\/:*?"<>|]/g, "")
      .replace(/\s+/g, "_")
      .replace(/_+/g, "_")
      .replace(/^_+|_+$/g, "");

    if (!clean) clean = "capa";
    return clean;
  }

  /**
   * Búsqueda exhaustiva de la información y host de una capa
   */
  findLayerInfo(layerName) {
    const cleanTitle = this.getCleanLayerTitle(layerName);

    // 1. Delegar en IClipLayer si existe
    if (typeof IClipLayer !== "undefined") {
      try {
        const dummy = new IClipLayer();
        const info = dummy.findLayerInfo(layerName);
        if (info && (info.host || info.isLocalGeoJSON)) {
          return {
            name: info.name || layerName,
            title: cleanTitle || info.title || layerName,
            host: info.host,
            isLocalGeoJSON: !!info.isLocalGeoJSON,
            localData: info.localData,
          };
        }
      } catch (e) {}
    }

    // 2. Buscar en la variable global data o app.data (data.json de IDESA)
    const dataSources = [
      typeof data !== "undefined" ? data : null,
      typeof app !== "undefined" && app.data ? app.data : null,
    ];

    const cleanLayer = layerName.includes(":") ? layerName.split(":")[1] : layerName;

    for (const d of dataSources) {
      if (d && Array.isArray(d.items)) {
        for (const it of d.items) {
          if (it && it.allowed_layers && Array.isArray(it.allowed_layers)) {
            for (const al of it.allowed_layers) {
              const alClean = al.includes(":") ? al.split(":")[1] : al;
              if (al === layerName || alClean === cleanLayer || al === cleanLayer) {
                return {
                  name: al,
                  title: cleanTitle || al,
                  host: it.host || "",
                };
              }
            }
          }
        }
      }
    }

    // 3. Fallback en overlayMaps
    if (typeof overlayMaps !== "undefined" && overlayMaps[layerName]) {
      const om = overlayMaps[layerName];
      const host = om._url || (om.options && om.options.url) || "";
      if (host) {
        return {
          name: layerName,
          title: cleanTitle || (om.options && (om.options.title || om.options.layers)) || layerName,
          host: host,
        };
      }
    }

    // 4. addedLayers
    if (typeof addedLayers !== "undefined") {
      const found = addedLayers.find((l) => l.name === layerName || l.id === layerName);
      if (found) {
        if (found.layer && (found.layer.features || found.layer.type === "FeatureCollection")) {
          return {
            name: found.name || found.id,
            title: cleanTitle || found.title || found.name || layerName,
            isLocalGeoJSON: true,
            localData: found.layer,
          };
        }
        return {
          name: found.name || found.id,
          title: cleanTitle || found.title || found.name || layerName,
          host: found.host || (found.layer && found.layer.host) || "",
        };
      }
    }

    return {
      name: layerName,
      title: cleanTitle || layerName,
      host: "",
    };
  }

  async detectGeometryColumn(wfsUrl, typeName) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);
      const urlJson = `${wfsUrl}?service=WFS&version=1.1.0&request=DescribeFeatureType&typeName=${encodeURIComponent(typeName)}&outputFormat=application/json`;
      const resJson = await fetch(urlJson, { signal: controller.signal });
      clearTimeout(timeoutId);
      if (resJson.ok) {
        const data = await resJson.json();
        if (data && data.featureTypes && data.featureTypes[0] && data.featureTypes[0].properties) {
          for (const prop of data.featureTypes[0].properties) {
            const type = (prop.type || prop.localType || "").toLowerCase();
            if (
              type.includes("geom") ||
              type.includes("polygon") ||
              type.includes("surface") ||
              type.includes("line") ||
              type.includes("point") ||
              type.includes("curve")
            ) {
              return prop.name;
            }
          }
        }
      }
    } catch (err) {}

    return "the_geom";
  }

  /**
   * Recolecta todas las capas activas del visor con metadatos completos
   */
  getAllActiveLayersMetadata() {
    const list = [];
    const seen = new Set();

    // 1. Capas activas en gestorMenu
    if (typeof gestorMenu !== "undefined") {
      const activeNames = typeof gestorMenu.getActiveLayersWithoutBasemap === "function"
        ? gestorMenu.getActiveLayersWithoutBasemap().map((l) => l.name)
        : (gestorMenu.activeLayers || []);

      activeNames.forEach((layerName) => {
        if (!layerName || seen.has(layerName)) return;
        if (gestorMenu.availableBaseLayers && gestorMenu.availableBaseLayers.includes(layerName)) return;
        if (typeof gestorMenu.layerIsWmts === "function" && gestorMenu.layerIsWmts(layerName)) return;

        const info = this.findLayerInfo(layerName);
        const cleanTitle = this.getCleanLayerTitle(layerName);
        let title = cleanTitle || info.title || layerName;
        let isRaster = false;

        try {
          const ld = gestorMenu.getLayerData(layerName);
          if (ld) {
            if (ld.title && ld.title !== layerName) title = ld.title;
            if (ld.capa && ld.capa.tipo === "raster") isRaster = true;
          }
        } catch (e) {}

        seen.add(layerName);
        list.push({
          id: layerName,
          name: info.name || layerName,
          title: title,
          host: info.host || "",
          isRaster: isRaster,
          isLocalGeoJSON: !!info.isLocalGeoJSON,
          localData: info.localData || null,
          type: isRaster ? "wms_raster" : (info.isLocalGeoJSON ? "local_vector" : "wms_vector"),
        });
      });
    }

    // 2. Capas agregadas por el usuario (KML, GeoJSON, Shapefile, WMS externo)
    if (typeof addedLayers !== "undefined") {
      addedLayers.forEach((lyr) => {
        if (!lyr.isActive) return;
        const lyrId = lyr.name || lyr.id;
        if (!lyrId || seen.has(lyrId)) return;

        const cleanTitle = this.getCleanLayerTitle(lyrId);
        const info = this.findLayerInfo(lyrId);
        seen.add(lyrId);
        list.push({
          id: lyrId,
          name: info.name || lyrId,
          title: cleanTitle || lyr.title || info.title || lyrId,
          host: info.host || "",
          isLocalGeoJSON: !!info.isLocalGeoJSON,
          localData: info.localData || null,
          type: info.isLocalGeoJSON ? "local_vector" : "external_wms",
        });
      });
    }

    // Ordenar segun el orden del visor si activeLayersOrderInstance existe
    if (
      typeof window !== "undefined" &&
      window.activeLayersOrderInstance &&
      Array.isArray(window.activeLayersOrderInstance.activeOrder) &&
      window.activeLayersOrderInstance.activeOrder.length > 0
    ) {
      const order = window.activeLayersOrderInstance.activeOrder;
      list.sort((a, b) => {
        const idxA = order.indexOf(a.id);
        const idxB = order.indexOf(b.id);
        if (idxA !== -1 && idxB !== -1) return idxA - idxB;
        if (idxA !== -1) return -1;
        if (idxB !== -1) return 1;
        return 0;
      });
    }

    return list;
  }

  /**
   * Dibuja en el modal la lista de capas activas con checkboxes y badges informativos
   */
  renderLayersChecklist() {
    const container = document.getElementById("qfieldLayersContainer");
    if (!container) return;

    const layers = this.getAllActiveLayersMetadata();
    if (layers.length === 0) {
      container.innerHTML = `
        <div style="padding: 10px; background: #fff3cd; color: #856404; border: 1px solid #ffeeba; border-radius: 4px; font-size: 12px;">
          <i class="fa-solid fa-triangle-exclamation"></i> No hay capas temáticas activas en este momento. Active capas en el menú lateral o agregue archivos KML/GeoJSON antes de generar el paquete.
        </div>
      `;
      $("#ejec_gp").addClass("ag-btn-disabled");
      return;
    }

    let html = `
      <div style="max-height: 155px; overflow-y: auto; border: 1px solid #ccc; border-radius: 4px; padding: 6px; background: #fff; margin-top: 5px; margin-bottom: 12px; box-shadow: inset 0 1px 3px rgba(0,0,0,0.05);">
        <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom: 6px; padding-bottom: 4px; border-bottom: 1px solid #eee;">
          <span style="font-size: 11px; font-weight: bold; color: #555;">Seleccionar capas a incluir (${layers.length} activas):</span>
          <div>
            <button type="button" id="btnQFieldSelectAll" class="btn btn-xs btn-default" style="font-size:10px; padding:1px 5px;">Todas</button>
            <button type="button" id="btnQFieldDeselectAll" class="btn btn-xs btn-default" style="font-size:10px; padding:1px 5px;">Ninguna</button>
          </div>
        </div>
    `;

    layers.forEach((lyr) => {
      let badgeColor = "#5cb85c";
      let badgeText = "Vector / WFS";

      if (lyr.isLocalGeoJSON) {
        badgeColor = "#0275d8";
        badgeText = "Local (KML/SHP)";
      } else if (lyr.isRaster || !lyr.host || lyr.type === "external_wms") {
        badgeColor = "#f0ad4e";
        badgeText = "WMS Online";
      }

      const badge = `<span class="label" style="background-color:${badgeColor}; font-size:9px; margin-left: 5px;">${badgeText}</span>`;

      html += `
        <div class="qfield-layer-row" data-layer-id="${lyr.id}" style="display:flex; align-items:center; justify-content:space-between; padding: 3px 2px; font-size: 12px; border-bottom: 1px dashed #f0f0f0;">
          <label style="font-weight: normal; margin-bottom: 0; cursor: pointer; display: flex; align-items: center; width: 100%; min-width: 0;">
            <input type="checkbox" class="qfield-layer-chk" data-layer-id="${lyr.id}" checked style="margin: 0 6px 0 0; flex-shrink: 0;" />
            <span style="overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 175px;" title="${lyr.title}">${lyr.title}</span>
          </label>
          <div style="display:flex; align-items:center; gap:3px; flex-shrink: 0;">
            ${badge}
            <div style="display:flex; gap:1px; margin-left:4px;">
              <button type="button" class="btn btn-default btn-xs btn-qfield-move-up" title="Mover arriba" style="padding: 0 4px; font-size: 9px; line-height: 14px; height: 16px;">▲</button>
              <button type="button" class="btn btn-default btn-xs btn-qfield-move-down" title="Mover abajo" style="padding: 0 4px; font-size: 9px; line-height: 14px; height: 16px;">▼</button>
            </div>
          </div>
        </div>
      `;
    });

    html += `</div>`;
    container.innerHTML = html;

    $(container).find(".btn-qfield-move-up").off("click").on("click", function(e) {
      e.preventDefault();
      const row = $(this).closest(".qfield-layer-row");
      const prev = row.prev(".qfield-layer-row");
      if (prev.length > 0) {
        row.insertBefore(prev);
      }
    });

    $(container).find(".btn-qfield-move-down").off("click").on("click", function(e) {
      e.preventDefault();
      const row = $(this).closest(".qfield-layer-row");
      const next = row.next(".qfield-layer-row");
      if (next.length > 0) {
        row.insertAfter(next);
      }
    });

    $("#btnQFieldSelectAll").off("click").on("click", () => {
      $(".qfield-layer-chk").prop("checked", true).trigger("change");
    });
    $("#btnQFieldDeselectAll").off("click").on("click", () => {
      $(".qfield-layer-chk").prop("checked", false).trigger("change");
    });

    $(".qfield-layer-chk").off("change").on("change", () => {
      const anyChecked = this.getSelectedLayerNames().length > 0;
      if (this.isAreaValid && anyChecked) {
        $("#ejec_gp").removeClass("ag-btn-disabled");
      } else {
        $("#ejec_gp").addClass("ag-btn-disabled");
      }
    });
  }

  getSelectedLayerNames() {
    const selected = [];
    $("#qfieldLayersContainer .qfield-layer-row").each(function () {
      const chk = $(this).find(".qfield-layer-chk");
      if (chk.is(":checked")) {
        selected.push(chk.data("layer-id"));
      }
    });
    return selected;
  }

  /**
   * Determina si el polígono de recorte corresponde a un rectángulo alineado con los ejes (BBOX).
   */
  isAxisAlignedRectangle(poly) {
    if (!poly || !poly.geometry) return false;
    if (poly.geometry.type !== "Polygon") return false;
    const rings = poly.geometry.coordinates;
    if (!rings || rings.length !== 1) return false;
    const coords = rings[0];
    if (!coords || (coords.length !== 5 && coords.length !== 4)) return false;
    const bbox = turf.bbox(poly);
    const [minX, minY, maxX, maxY] = bbox;
    for (let i = 0; i < coords.length; i++) {
      const [x, y] = coords[i];
      const onX = Math.abs(x - minX) < 1e-6 || Math.abs(x - maxX) < 1e-6;
      const onY = Math.abs(y - minY) < 1e-6 || Math.abs(y - maxY) < 1e-6;
      if (!onX || !onY) return false;
    }
    return true;
  }

  /**
   * Extrae todas las líneas componentes del borde de un polígono o multipolígono.
   */
  extractBoundaryLines(boundary) {
    if (!boundary) return [];
    if (boundary.type === "FeatureCollection") {
      const lines = [];
      turf.featureEach(boundary, (f) => {
        lines.push(...this.extractBoundaryLines(f));
      });
      return lines;
    }
    if (!boundary.geometry) return [];
    if (boundary.geometry.type === "LineString") {
      return [boundary];
    }
    if (boundary.geometry.type === "MultiLineString") {
      return boundary.geometry.coordinates.map((coords) => turf.lineString(coords));
    }
    return [];
  }

  /**
   * Recorta una línea contra un polígono arbitrario, asegurando que solo los tramos interiores se conserven.
   */
  clipLineToPolygon(lineFeat, clipPoly, boundaryLines) {
    if (turf.booleanWithin(lineFeat, clipPoly)) {
      return [lineFeat.geometry.coordinates];
    }
    if (!turf.booleanIntersects(lineFeat, clipPoly)) {
      return [];
    }

    let currentSegments = [lineFeat];
    for (const bLine of boundaryLines) {
      const nextSegments = [];
      for (const seg of currentSegments) {
        if (turf.booleanIntersects(seg, bLine)) {
          try {
            const split = turf.lineSplit(seg, bLine);
            if (split && split.features && split.features.length > 0) {
              nextSegments.push(...split.features);
            } else {
              nextSegments.push(seg);
            }
          } catch (e) {
            nextSegments.push(seg);
          }
        } else {
          nextSegments.push(seg);
        }
      }
      currentSegments = nextSegments;
    }

    const insideCoords = [];
    for (const seg of currentSegments) {
      const coords = seg.geometry ? seg.geometry.coordinates : null;
      if (!coords || coords.length < 2) continue;
      const len = turf.length(seg);
      if (len > 0) {
        const midPoint = turf.along(seg, len / 2);
        if (turf.booleanPointInPolygon(midPoint, clipPoly, { ignoreBoundary: false })) {
          insideCoords.push(coords);
        }
      }
    }
    return insideCoords;
  }

  clipFeatureCollection(sourceGeoJSON, clipPoly) {
    if (!sourceGeoJSON || !sourceGeoJSON.features || typeof turf === "undefined") {
      return sourceGeoJSON;
    }

    const isRect = this.isAxisAlignedRectangle(clipPoly);
    const bbox = turf.bbox(clipPoly);
    const clippedFeatures = [];

    let boundaryLines = [];
    if (!isRect) {
      try {
        const boundary = turf.polygonToLine(clipPoly);
        boundaryLines = this.extractBoundaryLines(boundary);
      } catch (e) {}
    }

    turf.featureEach(sourceGeoJSON, (feature) => {
      if (!feature || !feature.geometry) return;
      const geomType = feature.geometry.type;

      // 1. Polígonos y Multipolígonos
      if (geomType === "Polygon" || geomType === "MultiPolygon") {
        try {
          let clipped = null;
          if (isRect) {
            try {
              clipped = turf.bboxClip(feature, bbox);
            } catch (e) {}
          }
          if (
            !clipped ||
            !clipped.geometry ||
            !clipped.geometry.coordinates ||
            clipped.geometry.coordinates.length === 0
          ) {
            clipped = turf.intersect(feature, clipPoly);
          }
          if (
            clipped &&
            clipped.geometry &&
            clipped.geometry.coordinates &&
            clipped.geometry.coordinates.length > 0
          ) {
            clipped.properties = Object.assign({}, feature.properties);
            clippedFeatures.push(clipped);
          }
        } catch (err) {}
      }
      // 2. Líneas y Multilíneas
      else if (geomType === "LineString" || geomType === "MultiLineString") {
        try {
          if (isRect) {
            const clipped = turf.bboxClip(feature, bbox);
            if (clipped && clipped.geometry && clipped.geometry.coordinates) {
              const c = clipped.geometry.coordinates;
              const hasData =
                c.length > 0 &&
                (clipped.geometry.type.includes("Multi")
                  ? c.some((part) => part && part.length > 0)
                  : true);
              if (hasData) {
                clipped.properties = Object.assign({}, feature.properties);
                clippedFeatures.push(clipped);
              }
            }
          } else {
            const lineParts =
              geomType === "MultiLineString"
                ? feature.geometry.coordinates.map((coords) =>
                    turf.lineString(coords, feature.properties)
                  )
                : [feature];

            const insideSegments = [];
            for (const part of lineParts) {
              const inside = this.clipLineToPolygon(part, clipPoly, boundaryLines);
              insideSegments.push(...inside);
            }

            if (insideSegments.length === 1) {
              clippedFeatures.push({
                type: "Feature",
                properties: Object.assign({}, feature.properties),
                geometry: {
                  type: "LineString",
                  coordinates: insideSegments[0],
                },
              });
            } else if (insideSegments.length > 1) {
              clippedFeatures.push({
                type: "Feature",
                properties: Object.assign({}, feature.properties),
                geometry: {
                  type: "MultiLineString",
                  coordinates: insideSegments,
                },
              });
            }
          }
        } catch (err) {
          console.warn("Error recortando línea:", err);
        }
      }
      // 3. Puntos
      else if (geomType === "Point") {
        try {
          if (isRect) {
            const [x, y] = feature.geometry.coordinates;
            if (x >= bbox[0] && x <= bbox[2] && y >= bbox[1] && y <= bbox[3]) {
              clippedFeatures.push(JSON.parse(JSON.stringify(feature)));
            }
          } else {
            if (turf.booleanPointInPolygon(feature, clipPoly)) {
              clippedFeatures.push(JSON.parse(JSON.stringify(feature)));
            }
          }
        } catch (err) {}
      }
      // 4. Multipuntos
      else if (geomType === "MultiPoint") {
        try {
          const inside = feature.geometry.coordinates.filter((coord) => {
            if (isRect) {
              const [x, y] = coord;
              return x >= bbox[0] && x <= bbox[2] && y >= bbox[1] && y <= bbox[3];
            }
            return turf.booleanPointInPolygon(turf.point(coord), clipPoly);
          });
          if (inside.length > 0) {
            clippedFeatures.push({
              type: "Feature",
              properties: Object.assign({}, feature.properties),
              geometry: {
                type: "MultiPoint",
                coordinates: inside,
              },
            });
          }
        } catch (err) {}
      }
    });

    return turf.featureCollection(clippedFeatures);
  }

  isTransparentLayer(layerName) {
    const lower = String(layerName).toLowerCase();
    const transparentKeywords = [
      "parcela",
      "catastro",
      "depto",
      "departamento",
      "limite",
      "municipio",
      "barrio",
      "seccion",
      "lote",
      "circunscripcion",
      "ejido",
      "jurisdiccion",
    ];
    return transparentKeywords.some((kw) => lower.includes(kw));
  }

  /**
   * Intenta obtener el estilo SLD XML original del servidor WMS (GeoServer).
   * Es inmune a prefijos de namespace XML gracias a expresiones regulares globales.
   */
  async fetchLayerStyleFromSld(wmsUrl, layerName) {
    if (!wmsUrl) return null;
    const cleanUrl = wmsUrl.trim().split("?")[0].replace(/\/wfs\/?$/i, "/wms");
    const candidates = [layerName];
    if (layerName.includes(":")) {
      candidates.push(layerName.split(":")[1]);
    }

    for (const lyr of candidates) {
      const getStylesUrl = `${cleanUrl}?service=WMS&version=1.1.1&request=GetStyles&layers=${encodeURIComponent(lyr)}`;
      try {
        const controller = new AbortController();
        const tid = setTimeout(() => controller.abort(), 4500);
        const res = await fetch(getStylesUrl, { signal: controller.signal });
        clearTimeout(tid);

        if (res.ok) {
          const text = await res.text();
          if (
            text &&
            text.includes("<") &&
            (text.includes("Stroke") || text.includes("Fill") || text.includes("Symbolizer")) &&
            !text.includes("ExceptionReport") &&
            !text.includes("ServiceException")
          ) {
            // Extracción robusta de parámetros CSS/SVG de SLD (independiente de prefijos sld:, se:, etc.)
            const matchStroke = text.match(
              /<(?:[a-zA-Z0-9_-]+:)?(?:CssParameter|SvgParameter)\s+name=['"]stroke['"][^>]*>([^<]+)<\//i
            );
            const matchWidth = text.match(
              /<(?:[a-zA-Z0-9_-]+:)?(?:CssParameter|SvgParameter)\s+name=['"]stroke-width['"][^>]*>([^<]+)<\//i
            );
            const matchFill = text.match(
              /<(?:[a-zA-Z0-9_-]+:)?(?:CssParameter|SvgParameter)\s+name=['"]fill['"][^>]*>([^<]+)<\//i
            );
            const matchFillOp = text.match(
              /<(?:[a-zA-Z0-9_-]+:)?(?:CssParameter|SvgParameter)\s+name=['"]fill-opacity['"][^>]*>([^<]+)<\//i
            );
            const matchStrokeOp = text.match(
              /<(?:[a-zA-Z0-9_-]+:)?(?:CssParameter|SvgParameter)\s+name=['"]stroke-opacity['"][^>]*>([^<]+)<\//i
            );

            const strokeColor = matchStroke ? matchStroke[1].trim() : null;
            const strokeWidth = matchWidth ? parseFloat(matchWidth[1].trim()) : null;
            const fillColor = matchFill ? matchFill[1].trim() : null;
            const fillOpacity = matchFillOp ? parseFloat(matchFillOp[1].trim()) : null;
            const strokeOpacity = matchStrokeOp ? parseFloat(matchStrokeOp[1].trim()) : 1;

            if (strokeColor || fillColor) {
              const isTrans = this.isTransparentLayer(layerName);
              return {
                color: strokeColor || fillColor,
                strokeColor: strokeColor || fillColor,
                fillColor: fillColor || strokeColor,
                weight: strokeWidth || (isTrans ? 0.35 : 1.2),
                strokeWidth: strokeWidth || (isTrans ? 0.35 : 1.2),
                opacity: strokeOpacity !== null ? strokeOpacity : 1.0,
                fillOpacity: isTrans ? 0 : (fillOpacity !== null ? fillOpacity : (fillColor ? 0.35 : 0)),
                isTransparentFill: isTrans,
                rawSld: text,
              };
            }
          }
        }
      } catch (e) {}
    }
    return null;
  }

  /**
   * Intenta obtener los símbolos definidos en el WMS a través de GetLegendGraphic en formato JSON.
   */
  async fetchLegendJson(wmsUrl, layerName) {
    if (!wmsUrl) return null;
    const cleanUrl = wmsUrl.trim().split("?")[0].replace(/\/wfs\/?$/i, "/wms");
    const candidates = [layerName];
    if (layerName.includes(":")) {
      candidates.push(layerName.split(":")[1]);
    }

    for (const lyr of candidates) {
      const url = `${cleanUrl}?service=WMS&request=GetLegendGraphic&version=1.1.1&format=application/json&layer=${encodeURIComponent(lyr)}`;
      try {
        const controller = new AbortController();
        const tid = setTimeout(() => controller.abort(), 3500);
        const res = await fetch(url, { signal: controller.signal });
        clearTimeout(tid);

        if (res.ok) {
          const json = await res.json();
          if (json && json.Legend && json.Legend[0] && Array.isArray(json.Legend[0].rules)) {
            for (const rule of json.Legend[0].rules) {
              if (!rule.symbolizers || !Array.isArray(rule.symbolizers)) continue;
              for (const sym of rule.symbolizers) {
                if (sym.Line) {
                  return {
                    color: sym.Line.stroke || "#0088cc",
                    strokeColor: sym.Line.stroke || "#0088cc",
                    weight: parseFloat(sym.Line["stroke-width"] || 1.5),
                    opacity: parseFloat(sym.Line["stroke-opacity"] || 1),
                    fillOpacity: 0,
                    isTransparentFill: false,
                  };
                }
                if (sym.Polygon) {
                  const isTrans = this.isTransparentLayer(layerName);
                  return {
                    color: sym.Polygon.stroke || sym.Polygon.fill || "#3388ff",
                    strokeColor: sym.Polygon.stroke || sym.Polygon.fill || "#3388ff",
                    fillColor: sym.Polygon.fill || sym.Polygon.stroke || "#3388ff",
                    weight: parseFloat(sym.Polygon["stroke-width"] || 0.8),
                    fillOpacity: isTrans ? 0 : parseFloat(sym.Polygon["fill-opacity"] || 0.35),
                    isTransparentFill: isTrans,
                  };
                }
                if (sym.Point) {
                  const g = (sym.Point.graphics && sym.Point.graphics[0]) || {};
                  return {
                    color: g.fill || g.stroke || "#e41a1c",
                    strokeColor: g.stroke || "#333",
                    fillColor: g.fill || "#e41a1c",
                    size: parseFloat(g.size || 4),
                    weight: 1,
                    fillOpacity: 0.8,
                  };
                }
              }
            }
          }
        }
      } catch (e) {}
    }
    return null;
  }

  /**
   * Muestrea el color predominante de la imagen de la leyenda WMS mediante Canvas.
   */
  sampleColorFromLegendImage(imageUrl) {
    return new Promise((resolve) => {
      if (!imageUrl || typeof Image === "undefined" || typeof document === "undefined") {
        return resolve(null);
      }
      const img = new Image();
      img.crossOrigin = "Anonymous";
      const timer = setTimeout(() => resolve(null), 3000);
      img.onload = () => {
        clearTimeout(timer);
        try {
          const canvas = document.createElement("canvas");
          const w = img.naturalWidth || img.width || 20;
          const h = img.naturalHeight || img.height || 20;
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0);
          const imgData = ctx.getImageData(0, 0, w, h).data;
          let bestColor = null;
          let maxSat = -1;
          for (let i = 0; i < imgData.length; i += 4) {
            const r = imgData[i];
            const g = imgData[i + 1];
            const b = imgData[i + 2];
            const a = imgData[i + 3];
            if (a < 50) continue;
            // Omitir blancos o fondos muy claros
            if (r > 240 && g > 240 && b > 240) continue;
            const max = Math.max(r, g, b);
            const min = Math.min(r, g, b);
            const sat = max === 0 ? 0 : (max - min) / max;
            if (sat >= maxSat) {
              maxSat = sat;
              bestColor = `#${((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1)}`;
            }
          }
          resolve(bestColor);
        } catch (e) {
          resolve(null);
        }
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      img.src = imageUrl;
    });
  }

  /**
   * Resuelve el estilo visual exacto de una capa consultando SLD, Legend JSON, imagen de leyenda o visor.
   */
  async resolveLayerStyle(wmsUrl, layerName, layerTitle, geomType, layerId) {
    // 1. Intentar WMS GetStyles (SLD original del GeoServer)
    if (wmsUrl) {
      try {
        const sldStyle = await this.fetchLayerStyleFromSld(wmsUrl, layerName);
        if (sldStyle) return sldStyle;
      } catch (e) {}

      // 2. Intentar WMS GetLegendGraphic JSON
      try {
        const legendJsonStyle = await this.fetchLegendJson(wmsUrl, layerName);
        if (legendJsonStyle) return legendJsonStyle;
      } catch (e) {}

      // 3. Intentar muestrear color desde la imagen GetLegendGraphic PNG de la capa
      try {
        const cleanUrl = wmsUrl.trim().split("?")[0].replace(/\/wfs\/?$/i, "/wms");
        const legendImgUrl = `${cleanUrl}?service=WMS&request=GetLegendGraphic&format=image/png&version=1.1.1&layer=${encodeURIComponent(layerName)}&transparent=true`;
        const sampledColor = await this.sampleColorFromLegendImage(legendImgUrl);
        if (sampledColor) {
          const isTrans = this.isTransparentLayer(layerName);
          return {
            color: sampledColor,
            strokeColor: sampledColor,
            fillColor: sampledColor,
            weight: geomType === "Line" ? 2.0 : (isTrans ? 0.35 : 0.8),
            opacity: 1,
            fillOpacity: isTrans ? 0 : (geomType === "Polygon" ? 0.35 : 0),
            isTransparentFill: isTrans,
          };
        }
      } catch (e) {}
    }

    // 4. Buscar en imágenes de leyenda ya cargadas en el DOM del visor IDESA
    if (typeof document !== "undefined") {
      try {
        const cleanNom = layerName.includes(":") ? layerName.split(":")[1] : layerName;
        const domImgs = document.querySelectorAll("img.legend-img, .legend-layer img, img[src*='GetLegendGraphic']");
        for (const img of domImgs) {
          if (img && img.src && (img.src.includes(layerName) || img.src.includes(cleanNom))) {
            const sampled = await this.sampleColorFromLegendImage(img.src);
            if (sampled) {
              const isTrans = this.isTransparentLayer(layerName);
              return {
                color: sampled,
                strokeColor: sampled,
                fillColor: sampled,
                weight: geomType === "Line" ? 2.0 : (isTrans ? 0.35 : 0.8),
                opacity: 1,
                fillOpacity: isTrans ? 0 : (geomType === "Polygon" ? 0.35 : 0),
                isTransparentFill: isTrans,
              };
            }
          }
        }
      } catch (e) {}
    }

    // 5. Fallback a opciones de Leaflet y paleta semántica
    return this.getLayerStyle(layerId || layerName);
  }

  /**
   * Genera un archivo SLD 1.0 estándar para acompañar al GeoJSON en el archivo ZIP.
   */
  generateStandardSld(layerTitle, geomType, style) {
    const stroke = (style && (style.strokeColor || style.color)) || "#0088cc";
    const fill = (style && (style.fillColor || style.color)) || "#0088cc";
    const strokeWidth = (style && (style.weight || style.strokeWidth)) || (geomType === "Line" ? 2.0 : 0.8);
    const strokeOpacity = style && style.opacity !== undefined ? style.opacity : 1.0;
    const isTrans = style && style.isTransparentFill;
    const fillOpacity = isTrans ? 0 : (style && style.fillOpacity !== undefined ? style.fillOpacity : 0.35);

    let symbolizerXml = "";
    if (geomType === "Line") {
      symbolizerXml = `          <LineSymbolizer>
            <Stroke>
              <CssParameter name="stroke">${stroke}</CssParameter>
              <CssParameter name="stroke-width">${strokeWidth}</CssParameter>
              <CssParameter name="stroke-opacity">${strokeOpacity}</CssParameter>
              <CssParameter name="stroke-linejoin">round</CssParameter>
              <CssParameter name="stroke-linecap">round</CssParameter>
            </Stroke>
          </LineSymbolizer>`;
    } else if (geomType === "Point") {
      symbolizerXml = `          <PointSymbolizer>
            <Graphic>
              <Mark>
                <WellKnownName>circle</WellKnownName>
                <Fill>
                  <CssParameter name="fill">${fill}</CssParameter>
                </Fill>
                <Stroke>
                  <CssParameter name="stroke">#333333</CssParameter>
                  <CssParameter name="stroke-width">1</CssParameter>
                </Stroke>
              </Mark>
              <Size>${(style && style.size) || 8}</Size>
            </Graphic>
          </PointSymbolizer>`;
    } else {
      symbolizerXml = `          <PolygonSymbolizer>
            <Fill>
              <CssParameter name="fill">${fill}</CssParameter>
              <CssParameter name="fill-opacity">${fillOpacity}</CssParameter>
            </Fill>
            <Stroke>
              <CssParameter name="stroke">${stroke}</CssParameter>
              <CssParameter name="stroke-width">${strokeWidth}</CssParameter>
              <CssParameter name="stroke-opacity">${strokeOpacity}</CssParameter>
            </Stroke>
          </PolygonSymbolizer>`;
    }

    return `<?xml version="1.0" encoding="UTF-8"?>
<StyledLayerDescriptor version="1.0.0" xmlns="http://www.opengis.net/sld" xmlns:ogc="http://www.opengis.net/ogc" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <NamedLayer>
    <Name>${this.escapeXml(layerTitle)}</Name>
    <UserStyle>
      <Title>${this.escapeXml(layerTitle)}</Title>
      <FeatureTypeStyle>
        <Rule>
          <Name>rule1</Name>
          <Title>${this.escapeXml(layerTitle)}</Title>
${symbolizerXml}
        </Rule>
      </FeatureTypeStyle>
    </UserStyle>
  </NamedLayer>
</StyledLayerDescriptor>`;
  }

  getLayerStyle(layerName) {
    const defaultPalette = [
      "#e41a1c", "#377eb8", "#4daf4a", "#984ea3", "#ff7f00", "#ffff33", "#a65628", "#f781bf"
    ];
    let hash = 0;
    for (let i = 0; i < layerName.length; i++) {
      hash = layerName.charCodeAt(i) + ((hash << 5) - hash);
    }
    const fallbackColor = defaultPalette[Math.abs(hash) % defaultPalette.length];

    const isTrans = this.isTransparentLayer(layerName);
    let color = fallbackColor;
    let weight = isTrans ? 0.35 : 0.8;
    let opacity = 1.0;
    let fillOpacity = isTrans ? 0 : 0.25;

    if (typeof mapa !== "undefined" && mapa._layers) {
      for (const k in mapa._layers) {
        const lyr = mapa._layers[k];
        if (lyr && (lyr.name === layerName || lyr._name === layerName || (lyr.options && lyr.options.layers === layerName))) {
          if (lyr.options) {
            if (lyr.options.color) color = lyr.options.color;
            if (lyr.options.fillColor) color = lyr.options.fillColor;
            if (lyr.options.weight) weight = lyr.options.weight;
            if (lyr.options.opacity !== undefined) opacity = lyr.options.opacity;
            if (lyr.options.fillOpacity !== undefined) fillOpacity = lyr.options.fillOpacity;
          }
          break;
        }
      }
    }

    return {
      color: color,
      strokeColor: color,
      fillColor: color,
      weight: weight,
      strokeWidth: weight,
      opacity: opacity,
      fillOpacity: fillOpacity,
      isTransparentFill: isTrans
    };
  }

  escapeXml(str) {
    if (str === null || str === undefined) return "";
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&apos;");
  }

  hexToRgb(hex) {
    let clean = String(hex).replace("#", "");
    if (clean.length === 3) {
      clean = clean.split("").map((c) => c + c).join("");
    }
    const num = parseInt(clean, 16) || 0;
    const r = (num >> 16) & 255;
    const g = (num >> 8) & 255;
    const b = num & 255;
    return `${r},${g},${b}`;
  }

  /**
   * Construye un renderer de símbolo único (SimpleLine, SimpleFill, SimpleMarker)
   */
  buildSingleSymbolRenderer(style, geomType) {
    const strokeHex = (style && (style.strokeColor || style.color)) || "#0088cc";
    const fillHex = (style && (style.fillColor || style.color)) || "#0088cc";
    const strokeRgb = this.hexToRgb(strokeHex);
    const fillRgb = this.hexToRgb(fillHex);
    const symbolType = geomType === "Point" ? "marker" : geomType === "Line" ? "line" : "fill";

    const strokeWidthMm =
      parseFloat((style && (style.weight || style.strokeWidth)) || (geomType === "Line" ? 2.0 : 0.8)) *
      0.4;
    const isTrans = !!(style && style.isTransparentFill);
    const fillOpacityVal = isTrans
      ? 0
      : style && style.fillOpacity !== undefined
      ? parseFloat(style.fillOpacity)
      : 0.35;
    const fillAlphaInt = Math.round(fillOpacityVal * 255);
    const fillStyle = isTrans || fillOpacityVal === 0 ? "no" : "solid";
    const layerOpacity = style && style.opacity !== undefined ? style.opacity : 1;
    const markerSize = (style && style.size) || 3.5;

    let layerProps = "";
    if (symbolType === "line") {
      layerProps = `              <prop k="line_color" v="${strokeRgb},255"/>
              <prop k="line_width" v="${strokeWidthMm}"/>
              <prop k="line_style" v="solid"/>
              <prop k="capstyle" v="round"/>
              <prop k="joinstyle" v="round"/>`;
    } else if (symbolType === "fill") {
      layerProps = `              <prop k="color" v="${fillRgb},${fillAlphaInt}"/>
              <prop k="outline_color" v="${strokeRgb},255"/>
              <prop k="outline_width" v="${strokeWidthMm}"/>
              <prop k="outline_style" v="solid"/>
              <prop k="style" v="${fillStyle}"/>`;
    } else {
      const markerSizeMm = style && style.size ? Math.max(1.0, style.size * 0.265) : 3.0;
      layerProps = `              <prop k="color" v="${fillRgb},255"/>
              <prop k="outline_color" v="${strokeRgb},255"/>
              <prop k="outline_width" v="0.3"/>
              <prop k="outline_width_unit" v="MM"/>
              <prop k="name" v="circle"/>
              <prop k="size" v="${markerSizeMm.toFixed(2)}"/>
              <prop k="size_unit" v="MM"/>`;
    }

    return `      <renderer-v2 type="singleSymbol" symbollevels="0">
        <symbols>
          <symbol type="${symbolType}" name="0" alpha="${layerOpacity}" clip_to_extent="1">
            <layer class="Simple${symbolType.charAt(0).toUpperCase() + symbolType.slice(1)}" pass="0" locked="0">
${layerProps}
            </layer>
          </symbol>
        </symbols>
      </renderer-v2>`;
  }

  /**
   * Convierte un archivo SLD con reglas temáticas (Rule-based / Categorized) a un RuleRenderer nativo de QGIS.
   */
  parseSldToQgisRenderer(sldText, geomType, fallbackStyle) {
    if (!sldText || !sldText.includes("<")) return null;

    const ruleRegex = /<(?:[a-zA-Z0-9_-]+:)?Rule\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?Rule>/gi;
    const rules = [];
    let match;

    while ((match = ruleRegex.exec(sldText)) !== null) {
      const ruleContent = match[1];

      const titleMatch = ruleContent.match(/<(?:[a-zA-Z0-9_-]+:)?Title[^>]*>([^<]+)<\//i);
      const nameMatch = ruleContent.match(/<(?:[a-zA-Z0-9_-]+:)?Name[^>]*>([^<]+)<\//i);
      const label = (titleMatch ? titleMatch[1] : (nameMatch ? nameMatch[1] : "")).trim();

      // Extracción de filtros OGC (PropertyIsEqualTo, PropertyIsNotEqualTo, etc.)
      let filterExpr = "";
      const isEqualToMatch = ruleContent.match(
        /<(?:[a-zA-Z0-9_-]+:)?PropertyIsEqualTo\b[^>]*>([\s\S]*?)<\/(?:[a-zA-Z0-9_-]+:)?PropertyIsEqualTo>/i
      );
      if (isEqualToMatch) {
        const pMatch = isEqualToMatch[1].match(/<(?:[a-zA-Z0-9_-]+:)?PropertyName[^>]*>([^<]+)<\//i);
        const lMatch = isEqualToMatch[1].match(/<(?:[a-zA-Z0-9_-]+:)?Literal[^>]*>([^<]+)<\//i);
        if (pMatch && lMatch) {
          const prop = pMatch[1].trim();
          const val = lMatch[1].trim();
          const numVal = Number(val);
          if (!isNaN(numVal) && val !== "") {
            filterExpr = `&quot;${prop}&quot; = ${val}`;
          } else {
            filterExpr = `&quot;${prop}&quot; = '${val}'`;
          }
        }
      }

      const strokeMatch = ruleContent.match(
        /<(?:[a-zA-Z0-9_-]+:)?(?:CssParameter|SvgParameter)\s+name=['"]stroke['"][^>]*>([^<]+)<\//i
      );
      const widthMatch = ruleContent.match(
        /<(?:[a-zA-Z0-9_-]+:)?(?:CssParameter|SvgParameter)\s+name=['"]stroke-width['"][^>]*>([^<]+)<\//i
      );
      const fillMatch = ruleContent.match(
        /<(?:[a-zA-Z0-9_-]+:)?(?:CssParameter|SvgParameter)\s+name=['"]fill['"][^>]*>([^<]+)<\//i
      );
      const fillOpMatch = ruleContent.match(
        /<(?:[a-zA-Z0-9_-]+:)?(?:CssParameter|SvgParameter)\s+name=['"]fill-opacity['"][^>]*>([^<]+)<\//i
      );
      const strokeOpMatch = ruleContent.match(
        /<(?:[a-zA-Z0-9_-]+:)?(?:CssParameter|SvgParameter)\s+name=['"]stroke-opacity['"][^>]*>([^<]+)<\//i
      );
      const dashMatch = ruleContent.match(
        /<(?:[a-zA-Z0-9_-]+:)?(?:CssParameter|SvgParameter)\s+name=['"]stroke-dasharray['"][^>]*>([^<]+)<\//i
      );
      const linejoinMatch = ruleContent.match(
        /<(?:[a-zA-Z0-9_-]+:)?(?:CssParameter|SvgParameter)\s+name=['"]stroke-linejoin['"][^>]*>([^<]+)<\//i
      );
      const linecapMatch = ruleContent.match(
        /<(?:[a-zA-Z0-9_-]+:)?(?:CssParameter|SvgParameter)\s+name=['"]stroke-linecap['"][^>]*>([^<]+)<\//i
      );
      const sizeMatch = ruleContent.match(/<(?:[a-zA-Z0-9_-]+:)?Size[^>]*>([^<]+)<\//i);

      if (strokeMatch || fillMatch) {
        rules.push({
          label: label || `Regla ${rules.length + 1}`,
          filter: filterExpr,
          stroke: strokeMatch ? strokeMatch[1].trim() : null,
          strokeWidth: widthMatch ? parseFloat(widthMatch[1].trim()) : null,
          fill: fillMatch ? fillMatch[1].trim() : null,
          fillOpacity: fillOpMatch ? parseFloat(fillOpMatch[1].trim()) : null,
          strokeOpacity: strokeOpMatch ? parseFloat(strokeOpMatch[1].trim()) : 1,
          dash: dashMatch ? dashMatch[1].trim() : null,
          linejoin: linejoinMatch ? linejoinMatch[1].trim() : "round",
          linecap: linecapMatch ? linecapMatch[1].trim() : "round",
          size: sizeMatch ? parseFloat(sizeMatch[1].trim()) : null,
        });
      }
    }

    if (rules.length === 0) return null;

    const symbolType = geomType === "Point" ? "marker" : geomType === "Line" ? "line" : "fill";

    if (rules.length === 1 && !rules[0].filter) {
      const r = rules[0];
      const strokeHex = r.stroke || (r.fill || (fallbackStyle && fallbackStyle.color) || "#0088cc");
      const fillHex = r.fill || (r.stroke || (fallbackStyle && fallbackStyle.color) || "#0088cc");
      const strokeRgb = this.hexToRgb(strokeHex);
      const fillRgb = this.hexToRgb(fillHex);
      const strokeWidthMm = (r.strokeWidth || (geomType === "Line" ? 1.8 : 0.6)) * 0.4;
      const fillOpacityVal = r.fillOpacity !== null ? r.fillOpacity : (geomType === "Polygon" ? 0.75 : 0);
      const fillAlphaInt = Math.round(fillOpacityVal * 255);
      const lineStyle = r.dash ? "dash" : "solid";
      const fillStyle = fillOpacityVal === 0 ? "no" : "solid";

      let layerProps = "";
      if (symbolType === "line") {
        layerProps = `              <prop k="line_color" v="${strokeRgb},255"/>
              <prop k="line_width" v="${strokeWidthMm}"/>
              <prop k="line_style" v="${lineStyle}"/>
              <prop k="capstyle" v="${r.linecap || 'round'}"/>
              <prop k="joinstyle" v="${r.linejoin || 'round'}"/>`;
      } else if (symbolType === "fill") {
        layerProps = `              <prop k="color" v="${fillRgb},${fillAlphaInt}"/>
              <prop k="outline_color" v="${strokeRgb},255"/>
              <prop k="outline_width" v="${strokeWidthMm}"/>
              <prop k="outline_style" v="solid"/>
              <prop k="style" v="${fillStyle}"/>`;
      } else {
        const markerSizeMm = r.size ? Math.max(1.0, r.size * 0.265) : 3.0;
        const markerOutlineWidth = r.strokeWidth ? Math.max(0.15, r.strokeWidth * 0.265) : 0.3;
        layerProps = `              <prop k="color" v="${fillRgb},${fillAlphaInt || 255}"/>
              <prop k="outline_color" v="${strokeRgb},255"/>
              <prop k="outline_width" v="${markerOutlineWidth.toFixed(2)}"/>
              <prop k="outline_width_unit" v="MM"/>
              <prop k="name" v="circle"/>
              <prop k="size" v="${markerSizeMm.toFixed(2)}"/>
              <prop k="size_unit" v="MM"/>`;
      }

      return `      <renderer-v2 type="singleSymbol" symbollevels="0">
        <symbols>
          <symbol type="${symbolType}" name="0" alpha="${r.strokeOpacity}" clip_to_extent="1">
            <layer class="Simple${symbolType.charAt(0).toUpperCase() + symbolType.slice(1)}" pass="0" locked="0">
${layerProps}
            </layer>
          </symbol>
        </symbols>
      </renderer-v2>`;
    }

    // Múltiples reglas temáticas (RuleRenderer)
    const rootKey = `{rule_root_${Math.random().toString(36).substring(2, 9)}}`;
    let rulesXml = `      <renderer-v2 type="RuleRenderer" symbollevels="0">\n        <rules key="${rootKey}">\n`;
    let symbolsXml = `        <symbols>\n`;

    rules.forEach((r, idx) => {
      const ruleKey = `{rule_${idx}_${Math.random().toString(36).substring(2, 9)}}`;
      const filterAttr = r.filter ? ` filter="${r.filter}"` : "";
      const labelAttr = ` label="${this.escapeXml(r.label)}"`;

      rulesXml += `          <rule key="${ruleKey}" symbol="${idx}"${filterAttr}${labelAttr}/>\n`;

      const strokeHex = r.stroke || (r.fill || (fallbackStyle && fallbackStyle.color) || "#0088cc");
      const fillHex = r.fill || (r.stroke || (fallbackStyle && fallbackStyle.color) || "#0088cc");
      const strokeRgb = this.hexToRgb(strokeHex);
      const fillRgb = this.hexToRgb(fillHex);
      const strokeWidthMm = (r.strokeWidth || (geomType === "Line" ? 1.8 : 0.6)) * 0.4;
      const fillOpacityVal = r.fillOpacity !== null ? r.fillOpacity : (geomType === "Polygon" ? 0.75 : 0);
      const fillAlphaInt = Math.round(fillOpacityVal * 255);
      const lineStyle = r.dash ? "dash" : "solid";
      const fillStyle = fillOpacityVal === 0 ? "no" : "solid";
      const markerSize = r.size || 3.5;

      let layerProps = "";
      if (symbolType === "line") {
        layerProps = `              <prop k="line_color" v="${strokeRgb},255"/>
              <prop k="line_width" v="${strokeWidthMm}"/>
              <prop k="line_style" v="${lineStyle}"/>
              <prop k="capstyle" v="${r.linecap || 'round'}"/>
              <prop k="joinstyle" v="${r.linejoin || 'round'}"/>`;
      } else if (symbolType === "fill") {
        layerProps = `              <prop k="color" v="${fillRgb},${fillAlphaInt}"/>
              <prop k="outline_color" v="${strokeRgb},255"/>
              <prop k="outline_width" v="${strokeWidthMm}"/>
              <prop k="outline_style" v="solid"/>
              <prop k="style" v="${fillStyle}"/>`;
      } else {
        const markerSizeMm = r.size ? Math.max(1.0, r.size * 0.265) : 3.0;
        const markerOutlineWidth = r.strokeWidth ? Math.max(0.15, r.strokeWidth * 0.265) : 0.3;
        layerProps = `              <prop k="color" v="${fillRgb},${fillAlphaInt || 255}"/>
              <prop k="outline_color" v="${strokeRgb},255"/>
              <prop k="outline_width" v="${markerOutlineWidth.toFixed(2)}"/>
              <prop k="outline_width_unit" v="MM"/>
              <prop k="name" v="circle"/>
              <prop k="size" v="${markerSizeMm.toFixed(2)}"/>
              <prop k="size_unit" v="MM"/>`;
      }

      symbolsXml += `          <symbol type="${symbolType}" name="${idx}" alpha="${r.strokeOpacity}" clip_to_extent="1">\n` +
        `            <layer class="Simple${symbolType.charAt(0).toUpperCase() + symbolType.slice(1)}" pass="0" locked="0">\n` +
        `${layerProps}\n` +
        `            </layer>\n` +
        `          </symbol>\n`;
    });

    rulesXml += `        </rules>\n`;
    symbolsXml += `        </symbols>\n      </renderer-v2>`;

    return rulesXml + symbolsXml;
  }

  generateQgsProjectXml(processedLayers, clipBbox) {
    let layerTreeNodes = "";
    let mapLayersXml = "";

    const bbox = Array.isArray(clipBbox) && clipBbox.length >= 4 ? clipBbox : [-66.0, -26.0, -64.0, -24.0];
    const minX = bbox[0];
    const minY = bbox[1];
    const maxX = bbox[2];
    const maxY = bbox[3];

    // Capas base online conectadas por defecto
    const baseLayers = [
      {
        id: "base_google_satellite",
        name: "Google Satellite",
        source: "crs=EPSG:3857&amp;format&amp;type=xyz&amp;url=https://mt1.google.com/vt/lyrs%3Ds%26x%3D%7Bx%7D%26y%3D%7By%7D%26z%3D%7Bz%7D&amp;zmax=20&amp;zmin=0",
        checked: "Qt::Checked",
      },
      {
        id: "base_argenmap",
        name: "IGN Argenmap",
        source: "crs=EPSG:3857&amp;format&amp;type=xyz&amp;url=https://wms.ign.gob.ar/geoserver/gwc/service/tms/1.0.0/capabaseargenmap@EPSG%3A3857@png/%7Bz%7D/%7Bx%7D/%7B-y%7D.png&amp;zmax=19&amp;zmin=0&amp;http-header:referer=",
        checked: "Qt::Unchecked",
      },
    ];

    // 1. Árbol de capas: primero las capas temáticas/vectoriales en el orden visual definido por el usuario
    processedLayers.forEach((item) => {
      const safeId = this.escapeXml(item.id);
      const safeTitle = this.escapeXml(item.title);
      const safeSource = this.escapeXml(item.source);
      const safeProvider = this.escapeXml(item.provider || "ogr");
      layerTreeNodes += `    <layer-tree-layer id="${safeId}" name="${safeTitle}" source="${safeSource}" providerKey="${safeProvider}" provider="${safeProvider}" checked="Qt::Checked" expanded="1">
      <customproperties>
        <Option/>
      </customproperties>
    </layer-tree-layer>\n`;
    });

    // Luego las capas base al final del árbol (para quedar al fondo del mapa)
    baseLayers.forEach((base) => {
      layerTreeNodes += `    <layer-tree-layer id="${base.id}" name="${base.name}" source="${base.source}" providerKey="wms" checked="${base.checked}" expanded="0">
      <customproperties>
        <Option/>
      </customproperties>
    </layer-tree-layer>\n`;
    });

    // 2. Definición de maplayers para cada capa procesada
    processedLayers.forEach((item) => {
      const safeId = this.escapeXml(item.id);
      const safeTitle = this.escapeXml(item.title);
      const safeSource = this.escapeXml(item.source);

      if (item.type === "vector") {
        const geomType = item.geomType || "Polygon";
        let rendererXml = null;
        if (item.style && item.style.rawSld) {
          try {
            rendererXml = this.parseSldToQgisRenderer(item.style.rawSld, geomType, item.style);
          } catch (e) {
            console.warn("Error parsing SLD to QGIS renderer:", e);
          }
        }

        if (!rendererXml) {
          const strokeHex = (item.style && (item.style.strokeColor || item.style.color)) || "#0088cc";
          const fillHex = (item.style && (item.style.fillColor || item.style.color)) || "#0088cc";
          const strokeRgb = this.hexToRgb(strokeHex);
          const fillRgb = this.hexToRgb(fillHex);
          const symbolType = geomType === "Point" ? "marker" : geomType === "Line" ? "line" : "fill";

          const strokeWidthMm =
            parseFloat((item.style && (item.style.weight || item.style.strokeWidth)) || (geomType === "Line" ? 2.0 : 0.8)) *
            0.4;
          const isTrans = !!(item.style && item.style.isTransparentFill);
          const fillOpacityVal = isTrans
            ? 0
            : item.style && item.style.fillOpacity !== undefined
            ? parseFloat(item.style.fillOpacity)
            : 0.35;
          const fillAlphaInt = Math.round(fillOpacityVal * 255);
          const fillStyle = isTrans || fillOpacityVal === 0 ? "no" : "solid";
          const layerOpacity = item.style && item.style.opacity !== undefined ? item.style.opacity : 1;
          const markerSize = (item.style && item.style.size) || 3.5;

          let layerProps = "";
          if (symbolType === "line") {
            layerProps = `              <prop k="line_color" v="${strokeRgb},255"/>
              <prop k="line_width" v="${strokeWidthMm}"/>
              <prop k="line_style" v="solid"/>
              <prop k="capstyle" v="round"/>
              <prop k="joinstyle" v="round"/>`;
          } else if (symbolType === "fill") {
            layerProps = `              <prop k="color" v="${fillRgb},${fillAlphaInt}"/>
              <prop k="outline_color" v="${strokeRgb},255"/>
              <prop k="outline_width" v="${strokeWidthMm}"/>
              <prop k="outline_style" v="solid"/>
              <prop k="style" v="${fillStyle}"/>`;
          } else {
            const markerSizeMm = item.style && item.style.size ? Math.max(1.0, item.style.size * 0.265) : 3.0;
            layerProps = `              <prop k="color" v="${fillRgb},255"/>
              <prop k="outline_color" v="${strokeRgb},255"/>
              <prop k="outline_width" v="0.3"/>
              <prop k="outline_width_unit" v="MM"/>
              <prop k="name" v="circle"/>
              <prop k="size" v="${markerSizeMm.toFixed(2)}"/>
              <prop k="size_unit" v="MM"/>`;
          }

          rendererXml = `      <renderer-v2 type="singleSymbol" symbollevels="0">
        <symbols>
          <symbol type="${symbolType}" name="0" alpha="${layerOpacity}" clip_to_extent="1">
            <layer class="Simple${symbolType.charAt(0).toUpperCase() + symbolType.slice(1)}" pass="0" locked="0">
${layerProps}
            </layer>
          </symbol>
        </symbols>
      </renderer-v2>`;
        }

        mapLayersXml += `
    <maplayer type="vector" id="${safeId}" name="${safeTitle}" geometry="${geomType}" minScale="1e+08" maxScale="0" refreshOnNotifyEnabled="0" readOnly="0">
      <extent>
        <xmin>${minX}</xmin>
        <ymin>${minY}</ymin>
        <xmax>${maxX}</xmax>
        <ymax>${maxY}</ymax>
      </extent>
      <wgs84extent>
        <xmin>${minX}</xmin>
        <ymin>${minY}</ymin>
        <xmax>${maxX}</xmax>
        <ymax>${maxY}</ymax>
      </wgs84extent>
      <id>${safeId}</id>
      <datasource>${safeSource}</datasource>
      <layername>${safeTitle}</layername>
      <srs>
        <spatialrefsys nativeFormat="Wkt">
          <wkt>GEOGCRS["WGS 84",DATUM["World Geodetic System 1984",ELLIPSOID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],CS[ellipsoidal,2],AXIS["geodetic latitude (Lat)",north],AXIS["geodetic longitude (Lon)",east],USAGE[SCOPE["Horizontal, vertical and marine navigation and mobile devices."],AREA["World."],BBOX[-90,-180,90,180]],ID["EPSG",4326]]</wkt>
          <proj4>+proj=longlat +datum=WGS84 +no_defs</proj4>
          <srsid>3452</srsid>
          <srid>4326</srid>
          <authid>EPSG:4326</authid>
          <description>WGS 84</description>
        </spatialrefsys>
      </srs>
      <provider encoding="UTF-8">ogr</provider>
${rendererXml}
    </maplayer>`;
      } else if (item.type === "wms") {
        mapLayersXml += `
    <maplayer type="raster" id="${safeId}" name="${safeTitle}" minScale="1e+08" maxScale="0">
      <extent>
        <xmin>${minX}</xmin>
        <ymin>${minY}</ymin>
        <xmax>${maxX}</xmax>
        <ymax>${maxY}</ymax>
      </extent>
      <id>${safeId}</id>
      <datasource>${safeSource}</datasource>
      <layername>${safeTitle}</layername>
      <provider>wms</provider>
    </maplayer>`;
      }
    });

    // 3. Definición de maplayers para las capas base XYZ
    baseLayers.forEach((base) => {
      mapLayersXml += `
    <maplayer type="raster" id="${base.id}" name="${base.name}" minScale="1e+08" maxScale="0" autoRefreshTime="0" autoRefreshMode="Disabled" refreshOnNotifyEnabled="0" styleCategories="AllStyleCategories" hasScaleBasedVisibilityFlag="0">
      <extent>
        <xmin>-20037508.342789244</xmin>
        <ymin>-20037508.342789248</ymin>
        <xmax>20037508.342789244</xmax>
        <ymax>20037508.342789248</ymax>
      </extent>
      <wgs84extent>
        <xmin>-180</xmin>
        <ymin>-85.0511287798066</ymin>
        <xmax>180</xmax>
        <ymax>85.0511287798066</ymax>
      </wgs84extent>
      <id>${base.id}</id>
      <datasource>${base.source}</datasource>
      <layername>${base.name}</layername>
      <srs>
        <spatialrefsys nativeFormat="Wkt">
          <wkt>PROJCRS["WGS 84 / Pseudo-Mercator",BASEGEOGCRS["WGS 84",DATUM["World Geodetic System 1984",ELLIPSOID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],CS[ellipsoidal,2],AXIS["geodetic latitude (Lat)",north],AXIS["geodetic longitude (Lon)",east],USAGE[SCOPE["Web mapping and visualisation."],AREA["World."],BBOX[-85.06,-180,85.06,180]],ID["EPSG",4326]],CONVERSION["Popular Visualisation Pseudo-Mercator",METHOD["Popular Visualisation Pseudo Mercator",ID["EPSG",1024]],PARAMETER["Latitude of natural origin",0,ANGLEUNIT["degree",0.0174532925199433]],PARAMETER["Longitude of natural origin",0,ANGLEUNIT["degree",0.0174532925199433]],PARAMETER["False easting",0,LENGTHUNIT["metre",1]],PARAMETER["False northing",0,LENGTHUNIT["metre",1]]],CS[Cartesian,2],AXIS["easting (X)",east],AXIS["northing (Y)",north],USAGE[SCOPE["Web mapping and visualisation."],AREA["World between 85.06°S and 85.06°N."],BBOX[-85.06,-180,85.06,180]],ID["EPSG",3857]]</wkt>
          <proj4>+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +wktext +no_defs</proj4>
          <srsid>3857</srsid>
          <srid>3857</srid>
          <authid>EPSG:3857</authid>
          <description>WGS 84 / Pseudo-Mercator</description>
        </spatialrefsys>
      </srs>
      <provider>wms</provider>
      <pipe>
        <provider>
          <resampling maxOversampling="2" zoomedInResamplingMethod="nearestNeighbour" enabled="false" zoomedOutResamplingMethod="nearestNeighbour" />
        </provider>
        <rasterrenderer opacity="1" nodataColor="" band="1" type="singlebandcolordata" alphaBand="-1">
          <rasterTransparency />
        </rasterrenderer>
        <brightnesscontrast gamma="1" contrast="0" brightness="0" />
        <huesaturation invertColors="0" colorizeStrength="100" saturation="0" colorizeOn="0" colorizeGreen="128" colorizeBlue="128" grayscaleMode="0" colorizeRed="255" />
        <rasterresampler maxOversampling="2" />
      </pipe>
      <blendMode>0</blendMode>
    </maplayer>`;
    });

    return `<!DOCTYPE qgis PUBLIC 'http://mrcc.com/qgis.dtd' 'SYSTEM'>
<qgis projectname="Proyecto_QField_Campo" version="3.28.0">
  <homePath path=""/>
  <title>Proyecto QField - Salta IDESA</title>
  <projectCrs>
    <spatialrefsys nativeFormat="Wkt">
      <wkt>GEOGCRS["WGS 84",DATUM["World Geodetic System 1984",ELLIPSOID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],CS[ellipsoidal,2],AXIS["geodetic latitude (Lat)",north],AXIS["geodetic longitude (Lon)",east],USAGE[SCOPE["Horizontal, vertical and marine navigation and mobile devices."],AREA["World."],BBOX[-90,-180,90,180]],ID["EPSG",4326]]</wkt>
      <proj4>+proj=longlat +datum=WGS84 +no_defs</proj4>
      <srsid>3452</srsid>
      <srid>4326</srid>
      <authid>EPSG:4326</authid>
      <description>WGS 84</description>
    </spatialrefsys>
  </projectCrs>
  <mapcanvas name="theMapCanvas" annotationsVisible="1">
    <units>degrees</units>
    <extent>
      <xmin>${minX}</xmin>
      <ymin>${minY}</ymin>
      <xmax>${maxX}</xmax>
      <ymax>${maxY}</ymax>
    </extent>
    <rotation>0</rotation>
    <destinationsrs>
      <spatialrefsys nativeFormat="Wkt">
        <wkt>GEOGCRS["WGS 84",DATUM["World Geodetic System 1984",ELLIPSOID["WGS 84",6378137,298.257223563]],PRIMEM["Greenwich",0],CS[ellipsoidal,2],AXIS["geodetic latitude (Lat)",north],AXIS["geodetic longitude (Lon)",east],USAGE[SCOPE["Horizontal, vertical and marine navigation and mobile devices."],AREA["World."],BBOX[-90,-180,90,180]],ID["EPSG",4326]]</wkt>
        <proj4>+proj=longlat +datum=WGS84 +no_defs</proj4>
        <srsid>3452</srsid>
        <srid>4326</srid>
        <authid>EPSG:4326</authid>
        <description>WGS 84</description>
      </spatialrefsys>
    </destinationsrs>
  </mapcanvas>
  <layer-tree-group>
    <customproperties>
      <Option/>
    </customproperties>
${layerTreeNodes}
  </layer-tree-group>
  <projectlayers>
${mapLayersXml}
  </projectlayers>
</qgis>`;
  }

  /**
   * Intenta obtener GeoJSON por WFS primero por CQL y si falla por BBOX
   */
  async fetchWfsFeatures(wfsUrl, typeName, cqlPolygon, clipBbox) {
    const cleanTypeName = typeName;
    const geomField = await this.detectGeometryColumn(wfsUrl, cleanTypeName);

    // Intento 1: CQL INTERSECTS
    try {
      const cqlFilter = `INTERSECTS(${geomField},${cqlPolygon})`;
      const params1 = new URLSearchParams({
        service: "WFS",
        version: "1.0.0",
        request: "GetFeature",
        typeName: cleanTypeName,
        outputFormat: "application/json",
        srsName: "EPSG:4326",
        cql_filter: cqlFilter,
      });

      const controller1 = new AbortController();
      const tid1 = setTimeout(() => controller1.abort(), 10000);
      const res1 = await fetch(`${wfsUrl}?${params1.toString()}`, { signal: controller1.signal });
      clearTimeout(tid1);

      if (res1.ok) {
        const text1 = await res1.text();
        if (!text1.includes("ExceptionReport") && !text1.includes("ServiceException")) {
          const json1 = JSON.parse(text1);
          if (json1 && json1.features) {
            return json1;
          }
        }
      }
    } catch (err) {
      console.warn(`Intento 1 CQL falló para ${typeName}, probando con BBOX...`, err);
    }

    // Intento 2: BBOX estándar OGC WFS (infalible en GeoServer sin depender de nombres de columna geométrica)
    try {
      const bboxStr = `${clipBbox[0]},${clipBbox[1]},${clipBbox[2]},${clipBbox[3]},EPSG:4326`;
      const params2 = new URLSearchParams({
        service: "WFS",
        version: "1.0.0",
        request: "GetFeature",
        typeName: cleanTypeName,
        outputFormat: "application/json",
        srsName: "EPSG:4326",
        bbox: bboxStr,
      });

      const controller2 = new AbortController();
      const tid2 = setTimeout(() => controller2.abort(), 10000);
      const res2 = await fetch(`${wfsUrl}?${params2.toString()}`, { signal: controller2.signal });
      clearTimeout(tid2);

      if (res2.ok) {
        const text2 = await res2.text();
        if (!text2.includes("ExceptionReport") && !text2.includes("ServiceException")) {
          const json2 = JSON.parse(text2);
          if (json2 && json2.features) {
            return json2;
          }
        }
      }
    } catch (err) {
      console.warn(`Intento 2 BBOX falló para ${typeName}:`, err);
    }

    // Intento 3: Probar sin prefijo de namespace (ej. si typeName es geonode:algo probar solo algo)
    if (typeName.includes(":")) {
      const bareName = typeName.split(":")[1];
      try {
        const bboxStr = `${clipBbox[0]},${clipBbox[1]},${clipBbox[2]},${clipBbox[3]},EPSG:4326`;
        const params3 = new URLSearchParams({
          service: "WFS",
          version: "1.0.0",
          request: "GetFeature",
          typeName: bareName,
          outputFormat: "application/json",
          srsName: "EPSG:4326",
          bbox: bboxStr,
        });

        const controller3 = new AbortController();
        const tid3 = setTimeout(() => controller3.abort(), 10000);
        const res3 = await fetch(`${wfsUrl}?${params3.toString()}`, { signal: controller3.signal });
        clearTimeout(tid3);

        if (res3.ok) {
          const text3 = await res3.text();
          if (!text3.includes("ExceptionReport") && !text3.includes("ServiceException")) {
            const json3 = JSON.parse(text3);
            if (json3 && json3.features) {
              return json3;
            }
          }
        }
      } catch (e) {}
    }

    return null;
  }

  /**
   * Ejecuta el recorte y el empaquetado para QField
   */
  async executePackage() {
    const drawnShape = this.getDrawnShape();
    if (!drawnShape) {
      new UserMessage("Por favor dibuje un polígono o rectángulo sobre el área a recortar.", true, "warning");
      return;
    }

    if (!this.isAreaValid) {
      new UserMessage(`El área seleccionada excede el límite máximo seguro (${this.MAX_AREA_HA.toLocaleString("es-AR")} ha). Trace un área más pequeña.`, true, "warning");
      return;
    }

    const selectedLayerIds = this.getSelectedLayerNames();
    if (selectedLayerIds.length === 0) {
      new UserMessage("Seleccione al menos una capa activa para incluir en el paquete.", true, "warning");
      return;
    }

    const cqlPolygon = this.getPolygonWkt(drawnShape);
    const clipPoly = this.getClipPolygonTurf(drawnShape);
    if (!cqlPolygon || !clipPoly) {
      new UserMessage("No se pudo construir la geometría de recorte. Por favor vuelva a dibujarla.", true, "error");
      return;
    }

    // BBox del polígono [minX, minY, maxX, maxY]
    const clipBbox = turf.bbox(clipPoly);

    loadingBtn("on", "ejec_gp");
    const loaderEl = document.getElementById("download-loader");
    if (loaderEl) loaderEl.style.display = "block";

    try {
      const zip = new MiniZip();
      const allMetadata = this.getAllActiveLayersMetadata();
      const processedLayers = [];
      const reportLines = [];
      const usedFilenames = new Set();
      let vectorCount = 0;
      let wmsCount = 0;

      for (const layerId of selectedLayerIds) {
        let meta = allMetadata.find((m) => m.id === layerId);
        if (!meta) {
          const info = this.findLayerInfo(layerId);
          const cleanTitle = this.getCleanLayerTitle(layerId);
          meta = {
            id: layerId,
            name: info.name || layerId,
            title: cleanTitle || info.title || layerId,
            host: info.host || "",
            isLocalGeoJSON: !!info.isLocalGeoJSON,
            localData: info.localData || null,
          };
        }

        const cleanTechnical = String(meta.name || layerId).split(":").pop().replace(/[^a-zA-Z0-9_-]/g, "_");
        const safeTitle = this.getCleanLayerTitle(layerId) || meta.title || cleanTechnical;

        // Generar un nombre de archivo limpio y amigable basado en el título visible en el mapa
        const baseFilename = this.sanitizeFileNameFromTitle(safeTitle, cleanTechnical);
        let filename = `${baseFilename}.geojson`;
        let dupCounter = 1;
        while (usedFilenames.has(filename.toLowerCase())) {
          filename = `${baseFilename}_${dupCounter++}.geojson`;
        }
        usedFilenames.add(filename.toLowerCase());

        // CASO A: Capa local GeoJSON / KML / Shapefile subido
        if (meta.isLocalGeoJSON && meta.localData) {
          try {
            const clipped = this.clipFeatureCollection(meta.localData, clipPoly);
            const count = clipped && clipped.features ? clipped.features.length : 0;
            const geojsonStr = JSON.stringify(clipped, null, 2);
            zip.addFile(filename, geojsonStr);

            let geomType = "Polygon";
            if (count > 0 && clipped.features[0].geometry) {
              const gt = clipped.features[0].geometry.type;
              if (gt.includes("Point")) geomType = "Point";
              else if (gt.includes("Line")) geomType = "Line";
            }

            const style = await this.resolveLayerStyle(meta.host, meta.name, safeTitle, geomType, layerId);
            const sldFilename = `${baseFilename}.sld`;
            const sldContent = (style && style.rawSld) || this.generateStandardSld(safeTitle, geomType, style);
            zip.addFile(sldFilename, sldContent);

            processedLayers.push({
              id: `layer_${baseFilename}_${Date.now()}`,
              title: safeTitle,
              filename: filename,
              source: `./${filename}`,
              provider: "ogr",
              type: "vector",
              geomType: geomType,
              style: style,
            });
            vectorCount++;
            reportLines.push(`- [Vectorial Offline] ${safeTitle} (${filename} + ${sldFilename}): ${count} entidades recortadas con estilo original`);
          } catch (e) {
            console.warn(`Error recortando capa local ${cleanTechnical}:`, e);
          }
          continue;
        }

        // CASO B: Capa ráster declarada o sin host derivado
        if (meta.isRaster) {
          const wmsUrl = meta.host || "";
          if (wmsUrl) {
            processedLayers.push({
              id: `wms_${cleanTechnical}_${Date.now()}`,
              title: `${safeTitle} (WMS)`,
              layerName: meta.name,
              wmsUrl: wmsUrl,
              source: `crs=EPSG:4326&format=image/png&layers=${meta.name}&styles=&url=${encodeURIComponent(wmsUrl)}`,
              provider: "wms",
              type: "wms",
            });
            wmsCount++;
            reportLines.push(`- [Ráster WMS Online] ${safeTitle}`);
          }
          continue;
        }

        // CASO C: Capa vectorial de GeoServer (WFS con fallback a WMS)
        const rawHost = meta.host || "";
        const wfsUrl = this.getWfsUrl(rawHost);

        let wfsSuccess = false;
        if (wfsUrl) {
          try {
            const geojson = await this.fetchWfsFeatures(wfsUrl, meta.name, cqlPolygon, clipBbox);
            if (geojson && geojson.features) {
              const clipped = this.clipFeatureCollection(geojson, clipPoly);
              const count = clipped.features ? clipped.features.length : 0;
              const geojsonStr = JSON.stringify(clipped, null, 2);

              // Guardar el GeoJSON recortado directamente en el paquete con nombre limpio
              zip.addFile(filename, geojsonStr);

              let geomType = "Polygon";
              if (count > 0 && clipped.features[0].geometry) {
                const gt = clipped.features[0].geometry.type;
                if (gt.includes("Point")) geomType = "Point";
                else if (gt.includes("Line")) geomType = "Line";
              }

              // Resolver el estilo original del WMS / SLD y guardar archivo .sld
              const style = await this.resolveLayerStyle(rawHost, meta.name, safeTitle, geomType, layerId);
              const sldFilename = `${baseFilename}.sld`;
              const sldContent = (style && style.rawSld) || this.generateStandardSld(safeTitle, geomType, style);
              zip.addFile(sldFilename, sldContent);

              processedLayers.push({
                id: `layer_${baseFilename}_${Date.now()}`,
                title: safeTitle,
                filename: filename,
                source: `./${filename}`,
                provider: "ogr",
                type: "vector",
                geomType: geomType,
                style: style,
              });
              vectorCount++;
              wfsSuccess = true;
              reportLines.push(`- [Vectorial Offline] ${safeTitle} (${filename} + ${sldFilename}): ${count} entidades recortadas con estilo original WMS`);
            }
          } catch (err) {
            console.warn(`WFS falló para ${meta.name}:`, err);
          }
        }

        // Si falló WFS o no tenía WFS pero sí WMS, se agrega como conexión WMS online en QGIS
        if (!wfsSuccess && rawHost) {
          processedLayers.push({
            id: `wms_${cleanTechnical}_${Date.now()}`,
            title: `${safeTitle} (WMS Online)`,
            layerName: meta.name,
            wmsUrl: rawHost,
            source: `crs=EPSG:4326&format=image/png&layers=${meta.name}&styles=&url=${encodeURIComponent(rawHost)}`,
            provider: "wms",
            type: "wms",
          });
          wmsCount++;
          reportLines.push(`- [WMS Online] ${safeTitle}: WFS no disponible en el servidor, configurada como WMS remoto`);
        }
      }

      if (processedLayers.length === 0) {
        throw new Error("No se pudo procesar ninguna de las capas seleccionadas. Verifique la conexión a los servicios.");
      }

      // Generar el archivo de proyecto QGIS (.qgs)
      const qgsXml = this.generateQgsProjectXml(processedLayers, clipBbox);
      zip.addFile("proyecto_qfield.qgs", qgsXml);

      // Archivo de instrucciones LEAME.txt
      const nowStr = new Date().toLocaleString("es-AR");
      const readmeContent = `========================================================
PAQUETE PARA QFIELD / QGIS - GENERADO DESDE MAPAS IDESA
========================================================
Fecha de generación: ${nowStr}
Superficie recortada: ${this.lastCalculatedAreaHa.toFixed(1)} ha
Total de capas procesadas: ${processedLayers.length} de ${selectedLayerIds.length} seleccionadas

DETALLE DE CAPAS EN EL PAQUETE:
${reportLines.join("\n")}

ESTILOS VISUALES (WMS / SLD):
- El archivo 'proyecto_qfield.qgs' ya incluye la simbología y colores oficiales del servidor WMS aplicados automáticamente a cada capa vectorial.
- Además, cada capa GeoJSON viene acompañada de su archivo de estilo correspondiente '.sld' (ej. nombre_capa.sld) para facilitar su importación o personalización en cualquier SIG.

INSTRUCCIONES DE USO EN QFIELD / QGIS:
1. Descomprima este archivo ZIP en su computadora, tablet o teléfono móvil.
2. Abra la aplicación QField o QGIS en su dispositivo.
3. Abra el archivo de proyecto "proyecto_qfield.qgs".
4. Las capas vectoriales recortadas se cargarán automáticamente listas para usar sin conexión con sus colores y estilos originales.
5. El proyecto incluye 2 capas base conectadas (Google Satellite activa por defecto e IGN Argenmap) en la parte inferior del panel de capas.
6. Las capas marcadas como WMS/XYZ Online se conectarán automáticamente cuando el dispositivo disponga de conexión a Internet (WiFi/4G).
`;
      zip.addFile("LEAME.txt", readmeContent);

      // Generar el Blob y disparar la descarga
      const zipBlob = zip.generateBlob();
      const datePart = new Date().toISOString().slice(0, 10).replace(/-/g, "");
      const zipFilename = `Paquete_QField_${datePart}.zip`;
      downloadBlob(zipBlob, zipFilename);

      // Limpiar selección del mapa
      this.cleanupDrawnShape(drawnShape);

      new UserMessage(
        `Paquete para QField generado exitosamente: ${vectorCount} capas vectoriales recortadas offline, ${wmsCount} WMS online y mapas base conectados (Google Satélite y Argenmap).`,
        true,
        "information"
      );
    } catch (err) {
      console.error(err);
      new UserMessage(err.message || "Ocurrió un error al generar el paquete para QField.", true, "error");
    } finally {
      loadingBtn("off", "ejec_gp");
      if (loaderEl) loaderEl.style.display = "none";
    }
  }
}

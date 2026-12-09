# Informe de Saneamiento y Seguridad para Publicación en Servidor

Este paquete ha sido depurado y asegurado para su implementación directa en el servidor de producción. Se eliminaron dependencias no utilizadas, componentes obsoletos y vectores de vulnerabilidad identificados por análisis de código estático (SAST/SCA).

---

## 🛡️ Resumen de Correcciones Aplicadas

### 1. Eliminación del Módulo de Login Inactivo (Remediación de API GeoServer expuesta)
* **Motivo**: El visor es una herramienta de consulta pública/lectura y no requiere autenticación de usuarios. La plantilla original de Argenmap traía un componente residual (`login.js`) con llamadas a endpoints administrativos como `/geoserver/rest/security/self/password` y autenticación básica HTTP.
* **Acción**: Se eliminó por completo la carpeta `src/js/components/login/`, sus estilos (`login.css`), sus scripts y sus elementos del DOM (`#geoserver-login-btn` y `#login-wrapper`) en `index.html` y `app.js`.

### 2. Eliminación de Ejecución Dinámica de Código (`eval`)
* **Archivo**: `src/js/entities.js`
* **Motivo**: Contenía `this.callback = eval(this.callback);`, catalogado como vulnerabilidad CWE-95 por escáneres de seguridad.
* **Acción**: Se reemplazó por resolución segura de funciones globales en `window[this.callback]` sin invocar el motor de `eval()`. El conteo de llamadas `eval()` en todo el código pasó a **0**.

### 3. Remediación de Dependencias Críticas (CVEs)
* **Marked.js 2.0.0**: Se eliminó del `index.html`. Esta versión presentaba vulnerabilidades conocidas de XSS y ReDoS (CVE-2022-21680 y CVE-2022-21681) y no tenía ningún uso real en la lógica del visor.
* **Bootstrap 3.3.7**: Se retiró el enlace que apuntaba al sitio de documentación de Bootstrap (`getbootstrap.com/docs/...`) y se reemplazó por CDN estándar corporativo con atributos de Integridad de Subrecursos (**SRI**) mediante hashes SHA-512 (`integrity="..."` y `crossorigin="anonymous"`).
* **Leaflet 1.6.0**: Se incorporó el hash criptográfico SRI en su carga de JavaScript.

### 4. Mitigación de DOM XSS en Carga de Archivos
* **Archivo**: `src/js/components/openfiles/openfiles.js`
* **Acción**: Se modificó la renderización de nombres de archivo y capas importadas por el usuario, sustituyendo asignaciones `innerHTML` por `textContent` para neutralizar posibles vectores de inyección en archivos Shapefile/GeoJSON maliciosos.

### 5. Depuración de Archivos Residuales y Backups (Information Disclosure)
* Se excluyeron todos los archivos de respaldo acumulados (`src/config/backups/data.json.bak_*`).
* Se excluyó la carpeta `src/js/back/` con copias antiguas de scripts.
* Se excluyeron pipelines de CI/CD que no corresponden al servidor web.
* Se corrigió el error sintáctico de comillas dobles en la etiqueta `<link rel="icon">` de `index.html`.

---

## 🌐 Configuración Recomendada para el Servidor Web (Nginx / Apache / IIS)

Para obtener una calificación "A+" en escaneos de seguridad externos (como Mozilla Observatory o Qualys SSL Labs), se sugiere que el equipo de infraestructura aplique las siguientes cabeceras HTTP en el servidor web que aloja esta carpeta:

### Nginx (ejemplo de configuración de bloque de servidor):
```nginx
server {
    listen 443 ssl http2;
    server_name visor.tu-empresa.gob.ar;
    root /ruta/a/anti_geointa_conseguridad;
    index index.html;

    # Cabeceras de Seguridad HTTP
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "SAMEORIGIN" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header Permissions-Policy "geolocation=(self), microphone=(), camera=()" always;

    # Ocultar archivos que inicien con punto (.git, etc.)
    location ~ /\. {
        deny all;
    }

    # Bloquear extensiones de backup
    location ~* \.(bak|old|tmp|orig)$ {
        deny all;
    }
}
```

### Apache (`.htaccess` o `httpd.conf`):
```apache
<IfModule mod_headers.c>
    Header always set X-Content-Type-Options "nosniff"
    Header always set X-Frame-Options "SAMEORIGIN"
    Header always set Referrer-Policy "strict-origin-when-cross-origin"
    Header always set Strict-Transport-Security "max-age=31536000; includeSubDomains"
    Header always set Permissions-Policy "geolocation=(self), microphone=(), camera=()"
</IfModule>
```

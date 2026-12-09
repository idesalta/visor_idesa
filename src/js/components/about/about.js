/**
 * Represents a utility class to get data from various sources.
 */
class DataGetter {
  constructor() { }

  /**
   * Loads the content of a Markdown file from the specified URL and selects the specified lines.
   * @param {string} url - The URL of the Markdown file.
   * @param {number} from - The index of the first line to select.
   * @param {number} to - The index of the last line to select.
   * @returns {Promise<string>} - A promise that resolves with the selected text from the Markdown file.
   */
  loadMD(url, from, to) {
    return fetch(url)
      .then((response) => {
        if (!response.ok) throw new Error("HTTP " + response.status);
        return response.text();
      })
      .then((markdown) => {
        const html = typeof marked.parse === "function" ? marked.parse(markdown) : marked(markdown);
        const lines = html.split("\n");
        const selectedLines = lines.slice(from, to);
        const selectedText = selectedLines.join("\n");
        return selectedText;
      })
      .catch((error) => {
        console.error("Error loading the Markdown file:", error);
        return "";
      });
  }

  /**
   * Fetches data from the specified source URL using the fetch API.
   * @param {string} source - The URL of the data source.
   * @returns {Promise<any>} - A promise that resolves with the fetched data or null if an error occurs.
   */
  async fetchData(source) {
    try {
      const response = await fetch(source);

      if (!response.ok) {
        throw new Error(`An error has occurred: ${response.status}`);
      }

      const data = await response.json();
      return data;
    } catch (error) {
      console.error(`Failed to fetch data from ${source}:`, error);
      return null;
    }
  }
}

/**
 * Represents the About Us section.
 */
class AboutUs {
  constructor() {
    this.imgInDisplay = -1;
    this.thereIsAImg = false;
    this.contributors = [];
    this.tabs = [
      {
        name: "Acerca",
        id: "load-readme",
      },
      {
        name: "Funciones",
        id: "load-functions",
      },
    ];
    this.dataGetter = new DataGetter();
    this.check();
  }

  /**
   * Creates the About Us modal and its content.
   */
  createModalAbout() {
    const principalContainer = new AboutUsModal();
    principalContainer.createElement(this.tabs);

    this.addReadmeContent();
    this.addFunctionsContent();
  }

  /**
   * Adds the functions content to the functions container.
   */
  addFunctionsContent() {
    fetch("src/docs/features.md")
      .then((response) => {
        if (!response.ok) throw new Error("HTTP " + response.status);
        return response.text();
      })
      .then((markdown) => {
        if (!markdown) return;
        const html = typeof marked.parse === "function" ? marked.parse(markdown) : marked(markdown);
        const functionsContainer = document.getElementById("functions-container");
        if (functionsContainer) {
          const wrapper = document.createElement("div");
          wrapper.className = "features-content-wrapper";
          wrapper.style.margin = "10px 20px 20px 20px";
          wrapper.style.lineHeight = "1.5";
          wrapper.style.textAlign = "left";
          wrapper.innerHTML = html;
          functionsContainer.innerHTML = "";
          functionsContainer.appendChild(wrapper);
        }
      })
      .catch((error) => {
        console.error("Error loading functions:", error);
      });
  }

  /**
   * Adds the readme content to the readme container.
   */
  addReadmeContent() {
    const innerReadmeText = document.createElement("div");
    innerReadmeText.style.margin = "20px 25px";
    innerReadmeText.style.lineHeight = "1.6";
    innerReadmeText.style.textAlign = "justify";

    innerReadmeText.innerHTML = `
      <h3 style="margin-top: 0; color: #680205; text-align: center; font-weight: bold;">Visor de Mapas IDESA</h3>
      <p style="margin-top: 15px; font-size: 14px; color: #333;">
        <strong>MAPAS IDESA</strong> es el visor web oficial de la <strong>Infraestructura de Datos Espaciales de la Provincia de Salta (IDESA)</strong>. Permite visualizar, explorar y consultar capas de información geográfica pública provincial y nacional.
      </p>
      <p style="margin-top: 15px; margin-bottom: 25px; font-size: 14px; color: #333;">
        Este desarrollo toma como base tecnológica la plataforma de código abierto <strong>Argenmap</strong> creada por el <strong>Instituto Geográfico Nacional (IGN)</strong>, incorporando extensiones, geoprocesos y adaptaciones específicas para la provincia de Salta.
      </p>
    `;

    let readmeContainer = document.getElementById("readme-container");
    if (readmeContainer) {
      readmeContainer.prepend(innerReadmeText);
    }

    let linkRepo = document.getElementById("link-to-repo");
    if (linkRepo) {
      linkRepo.addEventListener("click", () => {
        this.goTo("https://github.com/idesalta/visor_idesa");
      });
    }
  }

  /**
   * Navigates to the specified URL.
   * @param {string} url - The URL to navigate to.
   */
  goTo(url) {
    window.open(url, "_blank");
  }

  /**
   * Shows the specified tab.
   * @param {number} tabIndex - The index of the tab to show.
   */
  showTab(tabIndex) {
    const contentToDisplay = document.querySelectorAll(".content-about-tab");
    contentToDisplay.forEach((el) =>
      el.classList.add("content-about-deactivate"),
    );
    if (contentToDisplay[tabIndex]) {
      contentToDisplay[tabIndex].classList.remove("content-about-deactivate");
    }

    const tabsToDisplay = document.querySelectorAll(".tab");
    tabsToDisplay.forEach((el) => el.classList.remove("tab-active"));
    if (tabsToDisplay[tabIndex]) {
      tabsToDisplay[tabIndex].classList.add("tab-active");
    }
  }

  /**
   * Toggles the visibility of the About Us modal.
   */
  toggleOpen() {
    if (!this.isVisible) {
      this.createModalAbout();
      this.showTab(0);
      this.isVisible = true;
    } else {
      const aboutPopup = document.getElementById("whole-about");
      if (aboutPopup) {
        aboutPopup.remove();
      }
      this.isVisible = false;
    }
  }

  /**
   * Añade un punto de notificación al elemento especificado solo si no se mostró antes.
   * @param {string} id - El ID del elemento al que se le agrega el punto de notificación.
   */
  addNoti(id) {
    if (document.getElementById("notification-dot")) return;
    localStorage.setItem("notificationDotShown", "true");
    const target = document.getElementById(id);
    if (target) {
      const dot = document.createElement("div");
      dot.className = "notification-dot";
      dot.id = "notification-dot";
      target.appendChild(dot);
    } else {
      this.waitForElementAndAddNoti(id);
    }
  }

  /**
   * Espera a que el elemento esté en el DOM y luego agrega el punto de notificación.
   * @param {string} id - El ID del elemento objetivo.
   */
  waitForElementAndAddNoti(id) {
    const targetNode = document.getElementById(id);
    if (targetNode) {
      this.addNoti(id);
      return;
    }
    const observer = new MutationObserver((mutations, obs) => {
      for (const mutation of mutations) {
        for (const node of mutation.addedNodes) {
          if (node.id === id) {
            this.addNoti(id);
            obs.disconnect();
            return;
          }
        }
      }
    });
    observer.observe(document.body, { childList: true, subtree: true });
  }

  /**
   * Verifica si hay funciones nuevas y muestra el dot solo la primera vez que hay un cambio.
   */
  check() {
    fetch("src/docs/features.md")
      .then((response) => (response.ok ? response.text() : ""))
      .then((markdown) => {
        if (!markdown) return;
        const lines = markdown.split("\n").filter((l) => l.trim().startsWith("-"));
        const count = lines.length;
        const lastFunctionSeen = localStorage.getItem("lastFunctionSeen");
        const notificationDotShown = localStorage.getItem("notificationDotShown") === "true";
        if (lastFunctionSeen === null || parseInt(lastFunctionSeen, 10) < count) {
          if (!notificationDotShown || parseInt(lastFunctionSeen, 10) < count) {
            this.addNoti("developerLogo");
            localStorage.setItem("lastFunctionSeen", count);
            localStorage.setItem("notificationDotShown", "true");
          }
        }
      })
      .catch((err) => console.error(err));
  }
}

const modalAboutUs = new AboutUs();
const dataGetter = new DataGetter();

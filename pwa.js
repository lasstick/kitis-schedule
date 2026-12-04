// ============================================================
// PWA-регистрация, обновление и подсказка установки на iOS.
// ============================================================

(() => {
  "use strict";

  if (!("serviceWorker" in navigator)) return;

  let refreshing = false;

  navigator.serviceWorker.addEventListener("controllerchange", () => {
    if (refreshing) return;
    refreshing = true;
    window.location.reload();
  });

  window.addEventListener("load", async () => {
    try {
      const registration = await navigator.serviceWorker.register("./service-worker.js", {
        scope: "./",
      });

      registration.addEventListener("updatefound", () => {
        const worker = registration.installing;
        if (!worker) return;

        worker.addEventListener("statechange", () => {
          if (worker.state !== "installed") return;
          if (!navigator.serviceWorker.controller) return; // первая установка
          showUpdateBanner(worker);
        });
      });

      // Проверяем обновления при возврате в приложение.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") registration.update().catch(() => {});
      });
    } catch (error) {
      console.warn("SW registration failed:", error);
    }
  });

  function showUpdateBanner(worker) {
    if (document.querySelector(".sw-update")) return;

    const banner = document.createElement("div");
    banner.className = "sw-update";
    banner.setAttribute("role", "status");

    const text = document.createElement("span");
    text.textContent = "Доступно обновление";

    const button = document.createElement("button");
    button.type = "button";
    button.textContent = "Обновить";
    button.addEventListener("click", () => {
      banner.remove();
      worker.postMessage({ type: "SKIP_WAITING" });
    });

    banner.append(text, button);
    const app = document.getElementById("app") || document.body;
    app.appendChild(banner);
  }

  // -------- iOS: подсказка «Поделиться → На экран Домой» --------

  const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const isStandalone =
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true;

  if (isIos && !isStandalone && !localStorage.getItem("kitis.iosHintShown")) {
    const timer = setTimeout(() => {
      const toast = window.kitisToast;
      if (typeof toast === "function") {
        toast("Установите приложение: Поделиться → На экран «Домой»", 6000);
        localStorage.setItem("kitis.iosHintShown", "1");
      }
    }, 4000);

    window.addEventListener("beforeunload", () => clearTimeout(timer));
  }
})();

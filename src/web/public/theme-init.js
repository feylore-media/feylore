(function () {
  var preference = localStorage.getItem("feylore-theme");
  var light =
    preference === "light" ||
    (preference === "system" &&
      !window.matchMedia("(prefers-color-scheme: dark)").matches);
  if (light) document.documentElement.dataset.theme = "light";

  /* Apply cached font descriptor for instant font rendering on page load.
     Skip on login/setup/reset-password paths to avoid flash on public pages. */
  var path = window.location.pathname;
  if (
    path === "/login" ||
    path === "/setup" ||
    path.indexOf("/auth/reset-password") === 0
  ) {
    return;
  }

  try {
    var raw = localStorage.getItem("feylore-app-font");
    if (!raw) return;
    var desc = JSON.parse(raw);
    if (!desc || !desc.cssFamily || !desc.userId) return;
    var fallback =
      desc.category === "serif"
        ? "Georgia, serif"
        : desc.category === "monospace"
          ? "ui-monospace, monospace"
          : "system-ui, sans-serif";
    var stack = '"' + desc.cssFamily + '", ' + fallback;
    document.documentElement.style.setProperty("--font-ui", stack);
    document.documentElement.style.setProperty("--font-display", stack);
  } catch (_) {
    /* ignore parse errors */
  }
})();

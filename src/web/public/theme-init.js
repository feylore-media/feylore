(function () {
  var preference = localStorage.getItem("feylore-theme");
  var light =
    preference === "light" ||
    (preference === "system" &&
      !window.matchMedia("(prefers-color-scheme: dark)").matches);
  if (light) document.documentElement.dataset.theme = "light";

  if (
    !/^\/(?:login|setup|auth\/reset-password)\/?$/.test(
      window.location.pathname,
    )
  ) {
    var preconnect = document.createElement("link");
    preconnect.rel = "preconnect";
    preconnect.href = "https://fonts.googleapis.com";
    document.head.appendChild(preconnect);

    var fontOrigin = document.createElement("link");
    fontOrigin.rel = "preconnect";
    fontOrigin.href = "https://fonts.gstatic.com";
    fontOrigin.crossOrigin = "anonymous";
    document.head.appendChild(fontOrigin);

    var stylesheet = document.createElement("link");
    stylesheet.rel = "stylesheet";
    stylesheet.href =
      "https://fonts.googleapis.com/css2?family=IBM+Plex+Mono:wght@400;500&family=Libre+Baskerville:ital,wght@0,400;0,700;1,400&family=Literata:opsz,wght@7..72,400;7..72,600&family=Source+Sans+3:wght@400;500;600&display=swap";
    document.head.appendChild(stylesheet);
  }
})();

(function () {
  var preference = localStorage.getItem("feylore-theme");
  var light =
    preference === "light" ||
    (preference === "system" &&
      !window.matchMedia("(prefers-color-scheme: dark)").matches);
  if (light) document.documentElement.dataset.theme = "light";
})();

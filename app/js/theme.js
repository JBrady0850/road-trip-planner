/* Theme (0.8.2): runs in <head> before first paint. Auto follows the device; Light and Dark are saved on this
   device only (localStorage rtp:theme). */
(function () {
  var KEY = "rtp:theme";
  function get() { try { var v = localStorage.getItem(KEY); return v === "light" || v === "dark" ? v : "auto"; } catch (e) { return "auto"; } }
  function apply(v) { if (v === "auto") document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", v); }
  apply(get());
  document.addEventListener("DOMContentLoaded", function () {
    var sel = document.getElementById("theme-sel");
    if (!sel) return;
    sel.value = get();
    sel.addEventListener("change", function () {
      var v = sel.value === "light" || sel.value === "dark" ? sel.value : "auto";
      try { if (v === "auto") localStorage.removeItem(KEY); else localStorage.setItem(KEY, v); } catch (e) { }
      apply(v);
    });
  });
})();

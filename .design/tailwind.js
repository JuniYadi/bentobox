/* design-studio preview loader. Written by `studio.mjs bootstrap`; do not edit.
 *
 * Preview mode only: Tailwind runs in the browser through the Play CDN, which Tailwind
 * documents as development-only. It needs network access and must never ship in a product.
 * Frames use utility class names and nothing else; this file does the setup.
 *
 * 1. Reads .design/theme.css (generated from DESIGN.md by `sync-tokens`) and injects it as
 *    <style type="text/tailwindcss">. The CDN cannot @import or <link> it.
 * 2. Loads the pinned Tailwind browser build.
 * 3. Lists classes that produced no CSS in <html data-studio-unknown-classes="...">,
 *    because Tailwind drops unknown classes silently. Must be empty before approval.
 */
(function () {
  var TAILWIND = "https://cdn.jsdelivr.net/npm/@tailwindcss/browser@4.3.5";

  function loadTheme() {
    // The Studio presets this when it renders an imported bundle through srcdoc.
    if (typeof window.__studioTheme === "string") return window.__studioTheme;
    var base = document.currentScript.src.replace(/[^/]*$/, "");
    var xhr = new XMLHttpRequest();
    xhr.open("GET", base + "theme.css", false);
    try {
      xhr.send();
    } catch (e) {
      /* status stays 0 */
    }
    if (xhr.status === 200) return xhr.responseText;
    console.error("[studio] .design/theme.css not loaded (HTTP " + xhr.status + "). Run: node studio.mjs sync-tokens, and serve .design/ over HTTP.");
    return "";
  }

  var css = loadTheme();
  if (css) {
    var theme = document.createElement("style");
    theme.type = "text/tailwindcss";
    theme.setAttribute("data-studio-theme", "");
    theme.textContent = css;
    document.head.appendChild(theme);
  }

  var cdn = document.createElement("script");
  cdn.src = TAILWIND;
  cdn.onload = function () {
    setTimeout(report, 400);
    setTimeout(report, 2000);
  };
  document.head.appendChild(cdn);

  function collect(rules, out) {
    for (var i = 0; i < rules.length; i++) {
      if (rules[i].selectorText) out.push(rules[i].selectorText);
      if (rules[i].cssRules) collect(rules[i].cssRules, out);
    }
  }

  // True when `.name` appears in a selector as a whole class name, not as a prefix of a longer one.
  function hasClass(selectors, name) {
    var needle = "." + CSS.escape(name);
    var at = -1;
    while ((at = selectors.indexOf(needle, at + 1)) !== -1) {
      if (!/[\w\-\\]/.test(selectors.charAt(at + needle.length))) return true;
    }
    return false;
  }

  function report() {
    var list = [];
    for (var i = 0; i < document.styleSheets.length; i++) {
      try {
        collect(document.styleSheets[i].cssRules, list);
      } catch (e) {
        /* cross-origin sheet */
      }
    }
    var selectors = list.join("\n");
    var seen = {};
    var unknown = [];
    document.querySelectorAll("[class]").forEach(function (el) {
      if (typeof el.className !== "string") return;
      el.className.split(/\s+/).forEach(function (c) {
        if (!c || seen[c]) return;
        seen[c] = 1;
        if (/^(group|peer)(\/|$)/.test(c)) return;
        if (!hasClass(selectors, c)) unknown.push(c);
      });
    });
    document.documentElement.setAttribute("data-studio-unknown-classes", unknown.join(" "));
    if (unknown.length) console.warn("[studio] classes with no generated CSS: " + unknown.join(" "));
  }
})();

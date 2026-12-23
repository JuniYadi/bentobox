const tabs = Array.from(document.querySelectorAll("[data-tab]"));
const panels = Array.from(document.querySelectorAll("[data-panel]"));

function selectTab(name) {
  for (const tab of tabs) {
    const active = tab.getAttribute("data-tab") === name;
    tab.classList.toggle("is-active", active);
    tab.setAttribute("aria-selected", String(active));
  }

  for (const panel of panels) {
    const active = panel.getAttribute("data-panel") === name;
    panel.classList.toggle("is-active", active);
    panel.hidden = !active;
  }
}

for (const tab of tabs) {
  tab.addEventListener("click", () => {
    const name = tab.getAttribute("data-tab");
    if (name) selectTab(name);
  });
}

async function hydrateLatestRelease() {
  try {
    const res = await fetch(
      "https://api.github.com/repos/JuniYadi/bentobox/releases/latest",
      { headers: { Accept: "application/vnd.github+json" } }
    );
    if (!res.ok) return;
    const data = await res.json();
    if (data && typeof data.tag_name === "string") {
      for (const el of document.querySelectorAll("[data-release-version]")) {
        el.textContent = data.tag_name;
      }
    }
    if (data && typeof data.html_url === "string") {
      for (const link of document.querySelectorAll("[data-release-link]")) {
        link.setAttribute("href", data.html_url);
      }
    }
  } catch {
    // Keep the static fallback version and releases/latest link.
  }
}

hydrateLatestRelease();

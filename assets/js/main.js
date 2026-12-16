// App bootstrap: hash router, theme toggle, card actions.
import prices from "./views/prices.js";
import wages from "./views/wages.js";
import markets from "./views/markets.js";
import economy from "./views/economy.js";
import people from "./views/people.js";
import refugees from "./views/refugees.js";
import humanitarian from "./views/humanitarian.js";
import { handleCardAction, skeleton, errorBox } from "./lib/ui.js";
import { purge } from "./lib/charts.js";

const VIEWS = [prices, wages, markets, economy, people, refugees, humanitarian];
const nav = document.getElementById("nav");
const root = document.getElementById("view");
let current = null;

nav.innerHTML = VIEWS.map((v) => `<a href="#${v.id}">${v.label}</a>`).join("");

async function route() {
  const id = location.hash.slice(1);
  const view = VIEWS.find((v) => v.id === id) ?? VIEWS[0];
  for (const a of nav.querySelectorAll("a")) {
    if (a.hash === `#${view.id}`) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  if (view === current) return;
  current = view;
  document.title = `${view.label} · Syria in Numbers`;

  // Each mount gets a fresh container, so a slow, superseded load can't
  // write into the view the user has since switched to.
  purge(root);
  const el = document.createElement("div");
  el.innerHTML = skeleton();
  root.replaceChildren(el);
  root.setAttribute("aria-busy", "true");
  try {
    await view.mount(el);
  } catch (err) {
    console.error(err);
    if (el.isConnected) el.innerHTML = errorBox(err);
  } finally {
    if (el.isConnected) root.removeAttribute("aria-busy");
  }
}

/* ---------- theme ---------- */
const toggle = document.getElementById("theme-toggle");
function setTheme(t, persist) {
  document.documentElement.dataset.theme = t;
  toggle.setAttribute("aria-label", `Switch to ${t === "dark" ? "light" : "dark"} theme`);
  if (persist) localStorage.setItem("sin-theme", t);
  if (current?.update && root.querySelector(".card")) current.update(); // charts read colours from CSS
}
setTheme(document.documentElement.dataset.theme, false);
toggle.addEventListener("click", () => setTheme(document.documentElement.dataset.theme === "dark" ? "light" : "dark", true));
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", (e) => {
  if (!localStorage.getItem("sin-theme")) setTheme(e.matches ? "dark" : "light", false);
});

// Charts adapt their layout to their width (see fit() in charts.js): redraw when crossing the phone breakpoint.
matchMedia("(max-width: 600px)").addEventListener("change", () => {
  if (current?.update && root.querySelector(".card")) current.update();
});

document.addEventListener("click", handleCardAction);
window.addEventListener("hashchange", route);
route();

/**
 * Tiered PDP detector:
 * 1) JSON-LD Product  2) OpenGraph meta  3) Domain-agnostic price mutation observer
 */

function parseJsonLd() {
  const nodes = [...document.querySelectorAll('script[type="application/ld+json"]')];
  for (const node of nodes) {
    try {
      const data = JSON.parse(node.textContent || "null");
      const items = Array.isArray(data) ? data : [data];
      for (const item of items) {
        const product =
          item?.["@type"] === "Product"
            ? item
            : item?.["@graph"]?.find((g) => g?.["@type"] === "Product");
        if (!product) continue;
        return {
          gtin: product.gtin13 || product.gtin || product.upc || null,
          sku: product.sku || null,
          mpn: product.mpn || null,
          brand: product.brand?.name || product.brand || null,
          title: product.name || null,
          price: product.offers?.price || product.offers?.[0]?.price || null,
          source: "json-ld",
        };
      }
    } catch {
      // ignore malformed JSON-LD
    }
  }
  return null;
}

function parseOpenGraph() {
  const price = document
    .querySelector('meta[property="product:price:amount"]')
    ?.getAttribute("content");
  const title =
    document.querySelector('meta[property="og:title"]')?.getAttribute("content") ||
    document.title;
  // A title alone is on nearly every page; require a product price.
  if (!price) return null;
  return { gtin: null, sku: null, mpn: null, brand: null, title, price, source: "open-graph" };
}

function injectHud(product) {
  if (document.getElementById("stackscout-hud-host")) return;
  const host = document.createElement("div");
  host.id = "stackscout-hud-host";
  host.style.all = "initial";
  host.style.position = "fixed";
  host.style.bottom = "16px";
  host.style.right = "16px";
  host.style.zIndex = "2147483647";
  const shadow = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = `
    .hud {
      font-family: ui-sans-serif, system-ui, sans-serif;
      background: #102820;
      color: #f2f8f5;
      padding: 12px 14px;
      border-radius: 12px;
      box-shadow: 0 12px 40px rgba(0,0,0,.25);
      max-width: 280px;
    }
    button {
      margin-top: 8px;
      width: 100%;
      border: 0;
      border-radius: 8px;
      padding: 8px 10px;
      background: #1f8f74;
      color: white;
      font-weight: 600;
      cursor: pointer;
    }
    .meta { opacity: .75; font-size: 11px; margin-top: 4px; }
  `;

  // Page-controlled strings (title, source) are only ever set via textContent.
  const hud = document.createElement("div");
  hud.className = "hud";
  const heading = document.createElement("div");
  const strong = document.createElement("strong");
  strong.textContent = "StackScout";
  heading.append(strong, " detected a product");
  const meta = document.createElement("div");
  meta.className = "meta";
  meta.textContent = `${product.title || "Unknown title"} · ${product.source}`;
  const button = document.createElement("button");
  button.id = "scout";
  button.textContent = "Compare net effective prices";
  hud.append(heading, meta, button);
  shadow.append(style, hud);
  shadow.getElementById("scout")?.addEventListener("click", () => {
    const q = product.gtin || product.sku || product.title || "";
    window.open(
      `http://127.0.0.1:43123/?q=${encodeURIComponent(q)}`,
      "_blank",
      "noopener,noreferrer"
    );
  });
  document.documentElement.appendChild(host);
}

let lastLookupKey = null;

function detect() {
  const product = parseJsonLd() || parseOpenGraph();
  if (!product) return;
  chrome.storage.session?.set?.({ current_pdp: { ...product, url: location.href } });
  injectHud(product);
  // The DOM mutates constantly; only look the product up once per distinct page/product.
  const key = [location.href, product.gtin, product.sku, product.title].join("|");
  if (key === lastLookupKey) return;
  lastLookupKey = key;
  chrome.runtime.sendMessage({ type: "RESOLVE_SKU", payload: product });
}

detect();

const observer = new MutationObserver(() => {
  window.clearTimeout(window.__stackscoutDebounce);
  window.__stackscoutDebounce = window.setTimeout(detect, 400);
});
observer.observe(document.body, { childList: true, subtree: true });

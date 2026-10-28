const API_BASE = "http://127.0.0.1:43123";

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (message?.type === "RESOLVE_SKU") {
    resolveSku(message.payload)
      .then(sendResponse)
      .catch((err) => sendResponse({ error: String(err) }));
    return true;
  }
  if (message?.type === "CHECK_CONFLICTING_EXTENSIONS") {
    chrome.management.getAll((exts) => {
      const conflicts = exts
        .filter((e) => e.enabled)
        .filter((e) =>
          /honey|capital one shopping|rakuten|retailmenot|pie/i.test(e.name)
        )
        .map((e) => ({ id: e.id, name: e.name }));
      sendResponse({ conflicts });
    });
    return true;
  }
});

async function resolveSku(payload) {
  const q = payload.gtin || payload.sku || payload.title || "";
  const res = await fetch(`${API_BASE}/api/search?q=${encodeURIComponent(q)}`);
  if (!res.ok) return { error: "No match" };
  return res.json();
}

chrome.alarms.create("stackscout-heartbeat", { periodInMinutes: 60 });
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "stackscout-heartbeat") {
    console.debug("[StackScout] heartbeat");
  }
});

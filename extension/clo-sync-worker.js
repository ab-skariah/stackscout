/**
 * Zero-credential CLO sync — sanitizes visible offer copy into chrome.storage.local.
 * Does not capture credentials or full account PII.
 */

function scrapeVisibleOffers() {
  const text = document.body?.innerText || "";
  const offers = [];
  const spendGet = [
    ...text.matchAll(/Spend\s+\$?([\d,]+)\+?.*?get\s+\$?([\d,]+)/gi),
  ];
  for (const m of spendGet.slice(0, 25)) {
    offers.push({
      issuer: location.hostname.includes("chase") ? "CHASE_OFFERS" : "AMEX_OFFERS",
      merchant_domain: null,
      min_spend: Number(m[1].replace(/,/g, "")),
      rebate_value: Number(m[2].replace(/,/g, "")),
      expires_at: null,
      captured_at: new Date().toISOString(),
      source_host: location.hostname,
    });
  }
  return offers;
}

function isOffersPage() {
  return /offer/i.test(location.pathname + location.hash);
}

async function persist() {
  // Never read page text outside an offers view (Chase matches broader banking pages).
  if (!isOffersPage()) return;
  const offers = scrapeVisibleOffers();
  if (!offers.length) return;
  const existing = (await chrome.storage.local.get("syncedClos")).syncedClos || [];
  await chrome.storage.local.set({
    syncedClos: [...offers, ...existing].slice(0, 200),
  });
}

setTimeout(persist, 500 + Math.floor(Math.random() * 450));

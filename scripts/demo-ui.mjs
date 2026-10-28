import { chromium } from "playwright";
import { mkdirSync, copyFileSync, existsSync } from "fs";

mkdirSync("/opt/cursor/artifacts", { recursive: true });
mkdirSync("/tmp/stackscout-demo/video", { recursive: true });

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({
  viewport: { width: 1280, height: 900 },
  recordVideo: {
    dir: "/tmp/stackscout-demo/video",
    size: { width: 1280, height: 900 },
  },
});
const page = await context.newPage();

await page.goto("http://127.0.0.1:43123/", { waitUntil: "networkidle" });
await page.waitForTimeout(1200);
await page.screenshot({
  path: "/opt/cursor/artifacts/stackscout_homepage.png",
  fullPage: true,
});

await page.getByRole("button", { name: "Technivorm Moccamaster" }).click();
await page.waitForSelector("text=Bloomingdale", { timeout: 20000 });
await page.waitForSelector("text=$224.08", { timeout: 20000 });
await page.waitForTimeout(1200);
await page.screenshot({
  path: "/opt/cursor/artifacts/stackscout_moccamaster_results.png",
  fullPage: true,
});

await page.getByRole("button", { name: "Why this rate?" }).first().click();
await page.waitForSelector("text=Portal rate audit", { timeout: 10000 });
await page.waitForTimeout(700);
await page.screenshot({
  path: "/opt/cursor/artifacts/stackscout_rate_audit.png",
});
await page.keyboard.press("Escape");
await page.waitForTimeout(400);

await page.getByRole("button", { name: "View Checkout Recipe" }).first().click();
await page.waitForSelector("text=Step-by-step checkout recipe", {
  timeout: 10000,
});
await page.waitForTimeout(900);
await page.screenshot({
  path: "/opt/cursor/artifacts/stackscout_checkout_recipe.png",
});

const video = page.video();
const videoPath = video ? await video.path() : null;
await context.close();
await browser.close();

if (videoPath && existsSync(videoPath)) {
  copyFileSync(
    videoPath,
    "/opt/cursor/artifacts/stackscout_search_to_checkout_demo.webm"
  );
}
console.log("Demo artifacts ready");

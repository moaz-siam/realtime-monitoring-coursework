import assert from "node:assert/strict";
import { test } from "node:test";
import { browser, json, server } from "../scripts/runtime.mjs";

test("Chrome receives real events in all modes and stops the previous stream on switch", { timeout: 40000 }, async () => {
  const app = await server(false);
  const chrome = await browser();
  try {
    const context = await chrome.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const observed = new Set();
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith("/api/updates")) observed.add(path);
    });
    page.on("websocket", (socket) => {
      if (new URL(socket.url()).pathname === "/api/updates/ws") observed.add("native ws");
    });
    await page.goto(app.origin);
    await page.waitForFunction(() => Number(document.querySelector("[data-testid=event-count]")?.textContent) > 0);
    assert.equal(await page.getByTestId("connection-status").textContent(), "Connected");
    async function switchTo(transport) {
      const count = Number(await page.getByTestId("event-count").textContent());
      await page.getByLabel("Transport").selectOption(transport);
      await page.waitForFunction((before) => Number(document.querySelector("[data-testid=event-count]")?.textContent) > before, count);
      assert.equal(await page.getByTestId("connection-status").textContent(), "Connected");
      assert.equal((await json(app.origin, "/health")).activeStreams, transport === "rest" ? 0 : 1);
    }
    await switchTo("sse");
    await switchTo("ws");
    await switchTo("rest");
    assert.deepEqual(observed, new Set(["/api/updates", "/api/updates/sse", "native ws"]));
    await page.setViewportSize({ width: 390, height: 844 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await context.setOffline(true);
    await page.getByText("Disconnected", { exact: true }).waitFor();
    await context.setOffline(false);
    await page.getByText("Connected", { exact: true }).waitFor();
    assert.deepEqual(errors, []);
    await context.close();
  } finally {
    await chrome.close();
    await app.stop();
  }
});

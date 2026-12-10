/**
 * Hermetic browser proof for #290. Uses local HTTPS/HTTP echo servers only;
 * no request is sent to OpenStreetMap or another public service.
 *
 * Run with:
 * CHROME_PATH=/path/to/chrome-headless-shell LD_LIBRARY_PATH=/path/to/chrome-libs pnpm exec vitest run --config vitest.browser.config.ts test/browser/osm-referrer.browser.test.ts
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createServer as createHttpServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import { launch, type Browser, type Page } from "puppeteer-core";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const LEAFLET_JS = join(ROOT, "node_modules/leaflet/dist/leaflet.js");
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
let httpsServer: Server;
let httpServer: Server;
let httpsOrigin: string;
let httpOrigin: string;
let browser: Browser;
let keyDir: string;
const httpsHits: Array<{ path: string; referer?: string }> = [];
const httpHits: Array<{ path: string; referer?: string }> = [];

function reply(req: IncomingMessage, res: ServerResponse, hits: Array<{ path: string; referer?: string }>): void {
  const path = new URL(req.url ?? "/", "http://localhost").pathname;
  hits.push({ path, referer: req.headers.referer });
  if (path === "/leaflet.js") {
    res.writeHead(200, { "content-type": "text/javascript" });
    res.end(readFileSync(LEAFLET_JS));
    return;
  }
  if (path.startsWith("/tile/")) {
    res.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });
    res.end(PNG);
    return;
  }
  if (path === "/" || path.startsWith("/ha/")) {
    res.writeHead(200, { "content-type": "text/html", "referrer-policy": "no-referrer" });
    res.end("<!doctype html><meta name='referrer' content='no-referrer'><script src='/leaflet.js'></script><div id='result'></div>");
    return;
  }
  res.writeHead(404).end();
}

async function listen(server: Server): Promise<number> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

describe("OSM tile referrer policy in a real browser (#290)", () => {
  beforeAll(async () => {
    keyDir = mkdtempSync(join(tmpdir(), "osm-referrer-"));
    const key = join(keyDir, "key.pem");
    const cert = join(keyDir, "cert.pem");
    const generated = spawnSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", key, "-out", cert, "-days", "1", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"], { stdio: "ignore" });
    if (generated.status !== 0) throw new Error("openssl is required to create a temporary local HTTPS certificate");
    httpsServer = createHttpsServer({ key: readFileSync(key), cert: readFileSync(cert) }, (req, res) => reply(req, res, httpsHits));
    httpServer = createHttpServer((req, res) => reply(req, res, httpHits));
    httpsOrigin = `https://localhost:${await listen(httpsServer)}`;
    httpOrigin = `http://localhost:${await listen(httpServer)}`;
    const chromePath = process.env.CHROME_PATH;
    if (!chromePath) throw new Error("CHROME_PATH must point to Chromium; this browser suite does not skip");
    browser = await launch({ executablePath: chromePath, headless: true, args: ["--no-sandbox", "--disable-gpu", "--ignore-certificate-errors"] });
  }, 60000);

  afterAll(async () => {
    await browser?.close();
    await new Promise<void>((resolve) => httpsServer?.close(() => resolve()));
    await new Promise<void>((resolve) => httpServer?.close(() => resolve()));
    if (keyDir) rmSync(keyDir, { recursive: true, force: true });
  });

  async function fetchTile(policy: "" | "strict-origin", target: string): Promise<Page> {
    const page = await browser.newPage();
    await page.goto(`${httpsOrigin}/ha/dashboard?private=1`, { waitUntil: "load" });
    await page.evaluate(({ policy, target }) => {
      const layer = (window as unknown as { L: { tileLayer: (url: string, options: object) => { createTile: (coords: { x: number; y: number; z: number }, done: () => void) => HTMLImageElement } } }).L.tileLayer(target, { referrerPolicy: policy });
      const image = layer.createTile({ x: 4, y: 5, z: 6 }, () => {});
      image.addEventListener("load", () => document.getElementById("result")?.setAttribute("data-loaded", "yes"));
      document.body.append(image);
    }, { policy, target });
    await page.waitForFunction(() => document.getElementById("result")?.getAttribute("data-loaded") === "yes", { timeout: 10000 });
    return page;
  }

  it("sends no Referer by default and only the HTTPS origin when opted in", async () => {
    const off = await fetchTile("", `${httpsOrigin}/tile/off/{z}/{x}/{y}.png`);
    await off.close();
    const on = await fetchTile("strict-origin", `${httpsOrigin}/tile/on/{z}/{x}/{y}.png`);
    await on.close();
    const offHit = httpsHits.find((hit) => hit.path.includes("/tile/off/"));
    const onHit = httpsHits.find((hit) => hit.path.includes("/tile/on/"));
    expect(offHit?.referer).toBeUndefined();
    expect(onHit?.referer).toBe(`${httpsOrigin}/`);
    expect(onHit?.referer).not.toMatch(/\/ha\/|\?/);
  });

  it("suppresses Referer on HTTPS-to-HTTP downgrade", async () => {
    const page = await fetchTile("strict-origin", `${httpOrigin}/tile/downgrade/{z}/{x}/{y}.png`);
    await page.close();
    const hit = httpHits.find((entry) => entry.path.includes("/tile/downgrade/"));
    expect(hit?.referer).toBeUndefined();
  });
});

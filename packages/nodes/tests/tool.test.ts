import { NonRetryableError } from "@agentforge/engine";
import { createServer, type RequestListener, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";

import { createToolExecutor, isPrivateAddress } from "../src/index.ts";
import { run } from "./support.ts";

let server: Server | undefined;
let hits = 0;

async function serve(listener: RequestListener): Promise<number> {
  hits = 0;
  server = createServer((req, res) => {
    hits += 1;
    listener(req, res);
  });
  await new Promise<void>((resolve) => server?.listen(0, "127.0.0.1", resolve));
  return (server.address() as AddressInfo).port;
}

afterEach(() => {
  server?.closeAllConnections();
  server?.close();
  server = undefined;
});

const tool = createToolExecutor({ allowedPrivateHosts: ["localhost"] });
const http = (http_url: string, extra: object = {}) => ({ tool_type: "http", http_url, ...extra });

describe("http tool", () => {
  it("sends the rendered request and returns the body", async () => {
    // Method, headers and templated body all reach the server.
    const port = await serve((req, res) => {
      let body = "";
      req.on("data", (part) => (body += String(part)));
      req.on("end", () =>
        res.end(`${String(req.method)} ${String(req.url)} ${String(req.headers["x-k"])} ${body}`),
      );
    });
    const config = http(`http://localhost:${String(port)}/{a}`, {
      http_method: "POST",
      http_headers: { "x-k": "v" },
      http_body_template: "q={b}",
    });
    expect((await run(tool, config, { a: "path", b: "text" })).output).toBe("POST /path v q=text");
  });

  it("parses JSON responses", async () => {
    // Structured output lets a router test individual fields.
    const port = await serve((_req, res) => {
      res.setHeader("content-type", "application/json; charset=utf-8").end('{"score":7}');
    });
    expect((await run(tool, http(`http://localhost:${String(port)}`))).output).toEqual({
      score: 7,
    });
  });

  it.each([
    [404, true],
    [429, false],
    [503, false],
  ])("fails on HTTP %i, permanently: %s", async (status, permanent) => {
    // Regression: error pages used to be passed downstream as successful output.
    const port = await serve((_req, res) => res.writeHead(status).end("oops"));
    const error: unknown = await run(tool, http(`http://localhost:${String(port)}`)).catch(
      (caught: unknown) => caught,
    );
    expect((error as Error).message).toBe(`HTTP ${String(status)}`);
    expect(error instanceof NonRetryableError).toBe(permanent);
  });

  it("refuses an oversized response", async () => {
    // Node outputs are stored in the database, so they are bounded.
    const port = await serve((_req, res) => res.end("x".repeat(2000)));
    const small = createToolExecutor({
      allowedPrivateHosts: ["localhost"],
      maxResponseBytes: 1000,
    });
    await expect(run(small, http(`http://localhost:${String(port)}`))).rejects.toThrow(
      "1000 bytes",
    );
  });

  it("stops when aborted", async () => {
    // A hanging server does not outlive the node.
    const abort = new AbortController();
    const port = await serve(() => {
      abort.abort(new Error("stop"));
    });
    const url = `http://localhost:${String(port)}`;
    await expect(run(tool, http(url), {}, abort.signal)).rejects.toThrow("stop");
  });

  it.each([["127.0.0.1"], ["localhost"]])("does not reach the private host %s", async (host) => {
    // Workflows must not be able to probe the worker's own network.
    const port = await serve((_req, res) => res.end("internal"));
    const strict = createToolExecutor({});
    await expect(run(strict, http(`http://${host}:${String(port)}`))).rejects.toThrow(
      NonRetryableError,
    );
    expect(hits).toBe(0);
  });

  it("does not follow a redirect to a private host", async () => {
    // Every hop is checked, not only the first address.
    const port = await serve((req, res) => {
      const { port: self } = server?.address() as AddressInfo;
      if (req.url === "/") res.writeHead(302, { location: `http://127.0.0.1:${String(self)}/in` });
      res.end("internal");
    });
    await expect(run(tool, http(`http://localhost:${String(port)}/`))).rejects.toThrow("private");
    expect(hits).toBe(1);
  });

  it.each([["file:///etc/passwd"], ["not a url"]])("refuses the url %s", async (url) => {
    // Only http and https are allowed once the template is filled in.
    await expect(run(tool, http(url))).rejects.toThrow(NonRetryableError);
  });
});

describe("isPrivateAddress", () => {
  it.each([
    ["10.1.2.3", true],
    ["172.31.0.1", true],
    ["192.168.1.1", true],
    ["169.254.169.254", true],
    ["100.64.0.1", true],
    ["0.0.0.0", true],
    ["::1", true],
    ["::ffff:127.0.0.1", true],
    ["64:ff9b::a9fe:a9fe", true],
    ["fd00::1", true],
    ["fe80::1", true],
    ["8.8.8.8", false],
    ["172.32.0.1", false],
    ["2606:4700::1111", false],
  ])("classifies %s as private: %s", (address, expected) => {
    // Covers loopback, private, link-local and cloud metadata ranges.
    expect(isPrivateAddress(address)).toBe(expected);
  });
});

describe("search tool", () => {
  it("returns clearly labelled mock results", async () => {
    // No search provider exists yet, and the output must not pretend otherwise.
    const config = { tool_type: "search", search_query_template: "about {a}" };
    expect((await run(tool, config, { a: "cats" })).output).toBe(
      'Mock search results: no search provider is configured. Query: "about cats"',
    );
  });
});

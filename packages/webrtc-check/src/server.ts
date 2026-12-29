import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import type { AddressInfo } from "node:net";
import { AgentSide } from "./agent.ts";

const framesSource = stripTypeScriptTypes(
  readFileSync(new URL("./frames.ts", import.meta.url), "utf8"),
);
const pageSource = readFileSync(new URL("./page.js", import.meta.url), "utf8");
const html = `<!doctype html><meta charset="utf-8"><title>check</title><script type="module" src="/page.js"></script>`;

export interface TestServer {
  port: number;
  server: Server;
  agents: AgentSide[];
  close(): Promise<void>;
}

export async function startServer(bindAddress: string | null): Promise<TestServer> {
  const agents: AgentSide[] = [];
  const server = createServer(async (req, res) => {
    res.setHeader("Connection", "close");
    const url = req.url ?? "/";
    if (req.method === "GET" && url === "/") {
      res.writeHead(200, { "content-type": "text/html" }).end(html);
    } else if (req.method === "GET" && url === "/page.js") {
      res.writeHead(200, { "content-type": "text/javascript" }).end(pageSource);
    } else if (req.method === "GET" && url === "/frames.js") {
      res.writeHead(200, { "content-type": "text/javascript" }).end(framesSource);
    } else if (req.method === "POST" && url === "/offer") {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(chunk as Buffer);
      try {
        const agent = new AgentSide({ bindAddress });
        agents.push(agent);
        const answer = await agent.answer(Buffer.concat(chunks).toString("utf8"));
        res.writeHead(200, { "content-type": "text/plain" }).end(answer);
      } catch (error) {
        res.writeHead(500).end(String(error));
      }
    } else {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    server,
    agents,
    close: () =>
      new Promise<void>((resolve) => {
        for (const agent of agents) agent.close();
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

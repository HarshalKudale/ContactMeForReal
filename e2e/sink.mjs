// A stand-in for the outside world: records every POST (webhooks, ntfy, Resend) for /_requests, answers Resend's domain
// list, and serves a blank page at /site so a browser can call the Worker from another origin.
import { createServer } from "node:http";

const requests = [];
createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    if (req.url === "/site") {
      res.setHeader("Content-Type", "text/html");
      return res.end("<!doctype html><title>Someone's website</title><h1>Contact us</h1>");
    }
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/_requests") return res.end(JSON.stringify(requests));
    if (req.method === "GET" && req.url === "/domains") return res.end(JSON.stringify({ object: "list", data: [{ name: "example.com", status: "verified" }] }));
    if (req.method === "POST") {
      requests.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString("utf8") });
      return res.end(JSON.stringify({ id: "fake" }));
    }
    res.statusCode = 404;
    res.end("{}");
  });
}).listen(Number(process.argv[2]), "127.0.0.1");

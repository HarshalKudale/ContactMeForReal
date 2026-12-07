// A stand-in for webhook receivers: records POSTs under /hook and lists them at /_requests.
import { createServer } from "node:http";

const requests = [];
createServer((req, res) => {
  const chunks = [];
  req.on("data", (c) => chunks.push(c));
  req.on("end", () => {
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/_requests") return res.end(JSON.stringify(requests));
    if (req.method === "POST" && req.url.startsWith("/hook")) {
      requests.push({ url: req.url, headers: req.headers, body: Buffer.concat(chunks).toString("utf8") });
      return res.end("{}");
    }
    res.statusCode = 404;
    res.end("{}");
  });
}).listen(Number(process.argv[2]), "127.0.0.1");

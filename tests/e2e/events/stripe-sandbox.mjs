import http from "node:http";
import { execFile, spawn } from "node:child_process";

// Passes this app's Stripe requests to the signed-in Stripe CLI, so the journeys use real sandbox
// Checkout and Stripe's own signed webhooks without a secret key. The CLI refuses live requests
// unless it is given --live, which is never passed; a live response also stops the run.
const port = Number(process.env.STRIPE_DOUBLE_PORT);
const listener = spawn(
  "stripe",
  [
    "listen",
    "--events",
    "checkout.session.completed",
    "--forward-to",
    `${process.env.STRIPE_DOUBLE_APP_URL}/api/webhooks/stripe`,
  ],
  { stdio: ["ignore", "ignore", "pipe"] }
);
let ready = false;
listener.stderr.on("data", (chunk) => {
  if (String(chunk).includes("Ready!")) ready = true;
});
for (const signal of ["SIGINT", "SIGTERM"])
  process.on(signal, () => {
    listener.kill();
    process.exit(0);
  });
process.on("exit", () => listener.kill());

const cli = (args) =>
  new Promise((resolve) =>
    execFile("stripe", args, { maxBuffer: 10_000_000 }, (_error, stdout, stderr) => {
      const text = stdout.includes("{") ? stdout : stderr;
      try {
        resolve(JSON.parse(text.slice(text.indexOf("{"), text.lastIndexOf("}") + 1)));
      } catch {
        resolve({ error: { message: `Stripe CLI: ${text.slice(0, 300)}` } });
      }
    })
  );

http
  .createServer(async (request, response) => {
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const url = new URL(request.url, `http://127.0.0.1:${port}`);
    const send = (body, status = 200) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(body));
    };
    if (url.pathname === "/health") return send({ ready }, ready ? 200 : 503);
    if (url.pathname.startsWith("/resend/"))
      return send(await cli(["events", "resend", url.pathname.split("/")[2]]));
    const params = [...(request.method === "GET" ? url.searchParams : new URLSearchParams(raw))];
    const args = [request.method.toLowerCase(), url.pathname];
    for (const [key, value] of params) args.push("-d", `${key}=${value}`);
    if (request.headers["stripe-version"]) args.push("-v", request.headers["stripe-version"]);
    if (request.headers["idempotency-key"]) args.push("-i", request.headers["idempotency-key"]);
    const body = await cli(args);
    if (body.livemode) process.exit(1);
    send(body, body.error ? 400 : 200);
  })
  .listen(port, "127.0.0.1");

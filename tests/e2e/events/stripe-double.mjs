import http from "node:http";
import { createHmac } from "node:crypto";

// A local stand-in for the parts of Stripe Checkout these journeys use. It checks that this app
// and its own bookkeeping agree; it does not prove Stripe accepts the same requests.
const [port, appUrl, secret] = [
  Number(process.env.STRIPE_DOUBLE_PORT),
  process.env.STRIPE_DOUBLE_APP_URL,
  process.env.STRIPE_WEBHOOK_SECRET,
];
const sessions = new Map();
const products = new Map();
const productRequests = new Map();
let counter = 0;
const nextId = (prefix) => `${prefix}_${Date.now().toString(36)}${++counter}`;
const field = (form, path) => form.get(path) ?? undefined;

async function deliver(session, eventId = nextId("evt"), type = "checkout.session.completed") {
  const payload = JSON.stringify({
    id: eventId,
    object: "event",
    type,
    created: Math.floor(Date.now() / 1000),
    data: { object: session.public },
  });
  const time = Math.floor(Date.now() / 1000);
  const signature = createHmac("sha256", secret).update(`${time}.${payload}`).digest("hex");
  const response = await fetch(`${appUrl}/api/webhooks/stripe`, {
    method: "POST",
    headers: { "stripe-signature": `t=${time},v1=${signature}` },
    body: payload,
  });
  session.lastEvent = eventId;
  return response.status;
}

http
  .createServer(async (request, response) => {
    const url = new URL(request.url, `http://127.0.0.1:${port}`);
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const form = new URLSearchParams(raw);
    const send = (body, status = 200) => {
      response.writeHead(status, { "Content-Type": "application/json" });
      response.end(JSON.stringify(body));
    };
    const [, area, id, action] = url.pathname.split("/");
    if (area === "health") return send({ ok: true });

    if (url.pathname === "/v1/products") {
      // Like Stripe, answer a repeated request with the first result.
      const key = request.headers["idempotency-key"] ?? nextId("key");
      const product = productRequests.get(key) ?? {
        id: nextId("prod"),
        object: "product",
        metadata: {},
      };
      productRequests.set(key, product);
      products.set(product.id, product);
      return send(product);
    }
    if (url.pathname === "/v1/customers") return send({ id: nextId("cus"), object: "customer" });
    if (url.pathname === "/v1/checkout/sessions" && request.method === "POST") {
      const lines = [];
      for (let index = 0; field(form, `line_items[${index}][quantity]`); index++) {
        const key = `line_items[${index}]`;
        const amount =
          Number(field(form, `${key}[price_data][unit_amount]`)) *
          Number(field(form, `${key}[quantity]`));
        const known = products.get(field(form, `${key}[price_data][product]`));
        const addonId = field(form, `${key}[price_data][product_data][metadata][addonId]`);
        lines.push({
          id: nextId("li"),
          object: "item",
          currency: "gbp",
          quantity: Number(field(form, `${key}[quantity]`)),
          amount_subtotal: amount,
          amount_discount: 0,
          amount_tax: 0,
          amount_total: amount,
          price: { product: known ?? { id: nextId("prod"), metadata: addonId ? { addonId } : {} } },
        });
      }
      const closes = Number(field(form, "expires_at"));
      const wait = closes - Date.now() / 1000;
      // Stripe accepts 30 minutes to 24 hours. A place is only held briefly, so a first payment must
      // say when it closes; a balance payment has no place to lose.
      const holdsPlace = field(form, "metadata[instalmentSequence]") !== "2";
      if (closes ? wait < 1800 || wait > 86400 : holdsPlace)
        return send({ error: { message: "expires_at is missing or out of range" } }, 400);
      const total = lines.reduce((sum, line) => sum + line.amount_total, 0);
      const metadata = Object.fromEntries(
        [...form].flatMap(([key, value]) => {
          const match = /^metadata\[(.+)\]$/.exec(key);
          return match ? [[match[1], value]] : [];
        })
      );
      const sessionId = nextId("cs_test");
      const session = {
        lines,
        public: {
          id: sessionId,
          object: "checkout.session",
          mode: "payment",
          url: `http://127.0.0.1:${port}/pay/${sessionId}`,
          success_url: field(form, "success_url").replace("{CHECKOUT_SESSION_ID}", sessionId),
          cancel_url: field(form, "cancel_url"),
          metadata,
          currency: "gbp",
          amount_subtotal: total,
          amount_total: total,
          total_details: { amount_discount: 0 },
          discounts: [],
          expires_at: closes || Math.floor(Date.now() / 1000) + 86400,
          status: "open",
          payment_status: "unpaid",
          payment_intent: null,
        },
      };
      sessions.set(sessionId, session);
      return send(session.public);
    }
    if (url.pathname === "/v1/refunds") {
      const refund = { id: nextId("re"), object: "refund", status: "succeeded" };
      return send(refund);
    }
    const expiring = /^\/v1\/checkout\/sessions\/([^/]+)\/expire$/.exec(url.pathname);
    if (expiring) {
      const session = sessions.get(expiring[1]);
      if (session?.public.status !== "open")
        return send({ error: { message: "This session is not open" } }, 400);
      session.public.status = "expired";
      return send(session.public);
    }
    const apiMatch = /^\/v1\/checkout\/sessions\/([^/]+)(\/line_items)?$/.exec(url.pathname);
    if (apiMatch) {
      const session = sessions.get(apiMatch[1]);
      if (!session) return send({ error: { message: "No such session" } }, 404);
      return send(
        apiMatch[2] ? { object: "list", data: session.lines, has_more: false } : session.public
      );
    }

    const session = sessions.get(id);
    if (!session) return send({ error: { message: `Not supported: ${url.pathname}` } }, 404);
    if (area === "retry")
      // Stripe can resend the same event, or a new event about the same payment.
      return send({
        same: await deliver(session, session.lastEvent),
        fresh: await deliver(session),
      });
    if (area === "fail")
      return send({
        status: await deliver(session, undefined, "checkout.session.async_payment_failed"),
      });
    if (area === "pay" && action === "bank") {
      // A bank payment finishes later, so the customer returns before anyone knows the result.
      Object.assign(session.public, { status: "complete", payment_intent: nextId("pi") });
      await deliver(session);
      response.writeHead(303, { Location: session.public.success_url });
      return response.end();
    }
    if (area === "pay" && action === "decline") {
      response.writeHead(303, { Location: `/pay/${id}?declined=1` });
      return response.end();
    }
    if (area === "pay" && session.public.status === "expired") {
      response.writeHead(200, { "Content-Type": "text/html" });
      return response.end("<!doctype html><title>Expired</title><h1>This page has expired</h1>");
    }
    if (area === "pay" && request.method === "POST") {
      Object.assign(session.public, {
        status: "complete",
        payment_status: "paid",
        payment_intent: nextId("pi"),
      });
      // The customer can be sent back before the website hears about the payment.
      const status = action === "slow" ? 200 : await deliver(session);
      if (status !== 200) return send({ error: `Webhook returned ${status}` }, 500);
      response.writeHead(303, { Location: session.public.success_url });
      return response.end();
    }
    response.writeHead(200, { "Content-Type": "text/html" });
    response.end(`<!doctype html><html lang="en"><title>Local payment page</title><main>
      <h1>Local payment page</h1><p data-amount>${session.public.amount_total}</p>
      ${url.searchParams.has("declined") ? '<p role="alert">Your card was declined.</p>' : ""}
      <form method="post"><button>Pay</button></form>
      <form method="post" action="/pay/${id}/slow"><button>Pay with a slow notice</button></form>
      <form method="post" action="/pay/${id}/bank"><button>Pay by bank</button></form>
      <form method="post" action="/pay/${id}/decline"><button>Pay with a declined card</button></form>
      <a href="${session.public.cancel_url.replace(/&/g, "&amp;")}">Back to the website</a></main></html>`);
  })
  .listen(port, "127.0.0.1");

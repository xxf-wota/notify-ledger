// notify-ledger staging worker
// Receives payment notifications pushed from the phone, holds them briefly,
// and hands them to your puller (script / cron / AI agent). Nothing else.
//
// Endpoints:
//   GET  /ping          -> health check, no auth
//   POST /push          -> store one notification   (header: x-key)
//   GET  /pull          -> list staged notifications, does NOT delete (x-key)
//   POST /ack {ids:[…]} -> delete the ones you have recorded          (x-key)
//
// The pull/ack split matters: if the puller crashes after pulling but before
// writing the ledger, the records are still here next run. Dedupe on `id`
// on the puller side.

export class Queue {
  constructor(ctx) {
    this.ctx = ctx;
  }

  async fetch(request) {
    const url = new URL(request.url);

    if (url.pathname === "/push" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      if (!body || typeof body.text !== "string" || !body.text) {
        return Response.json({ ok: false, error: "text required" }, { status: 400 });
      }
      const now = Date.now();
      const id = now.toString(36) + "-" + Math.random().toString(36).slice(2, 10);
      // Store only what the ledger needs. Never persist anything else the
      // phone happened to send.
      const item = {
        id,
        app: String(body.app || "").slice(0, 64),
        title: String(body.title || "").slice(0, 200),
        text: body.text.slice(0, 1000),
        received_at: new Date(now).toISOString(),
      };
      await this.ctx.storage.put("item:" + id, item);
      return Response.json({ ok: true, id });
    }

    if (url.pathname === "/pull" && request.method === "GET") {
      const all = await this.ctx.storage.list({ prefix: "item:" });
      const items = [...all.values()].sort((a, b) =>
        a.received_at < b.received_at ? -1 : 1
      );
      return Response.json({ ok: true, items });
    }

    if (url.pathname === "/ack" && request.method === "POST") {
      const body = await request.json().catch(() => null);
      const ids = Array.isArray(body?.ids) ? body.ids : [];
      if (ids.length) {
        await this.ctx.storage.delete(ids.map((id) => "item:" + id));
      }
      return Response.json({ ok: true, deleted: ids.length });
    }

    return new Response("not found", { status: 404 });
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/ping") {
      return Response.json({ ok: true, service: "notify-ledger" });
    }
    if (!env.SHARED_SECRET || request.headers.get("x-key") !== env.SHARED_SECRET) {
      return new Response("unauthorized", { status: 401 });
    }
    const stub = env.QUEUE.get(env.QUEUE.idFromName("main"));
    return stub.fetch(request);
  },
};

import { listOrders, viewCart } from "@twiggy/core";
import { userRoute } from "@/lib/http";

export const maxDuration = 60;
const POLL_MS = 2000;
const LIFETIME_MS = 55_000; // end before serverless limits do; EventSource reconnects by itself

/**
 * Live cart and order state for one user. It watches the database rather than in-process
 * events, so changes made from Claude Desktop or another server instance show up too.
 */
export const GET = userRoute(async (req, { db, user }) => {
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const ends = Date.now() + LIFETIME_MS;
      let last = "";
      try {
        controller.enqueue(encoder.encode("retry: 1000\n\n"));
        while (Date.now() < ends && !req.signal.aborted) {
          const [cart, orders] = await Promise.all([viewCart(db, user), listOrders(db, user, 3)]);
          const state = JSON.stringify({ cart, orders });
          controller.enqueue(encoder.encode(state === last ? ": keep-alive\n\n" : `event: state\ndata: ${state}\n\n`));
          last = state;
          await new Promise((r) => setTimeout(r, POLL_MS));
        }
      } catch (e) {
        if (!req.signal.aborted) console.error("Event stream:", e);
      }
      try { controller.close(); } catch { /* the client already left */ }
    },
  });
  return new Response(stream, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" } });
});

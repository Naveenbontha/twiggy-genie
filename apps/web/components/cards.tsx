"use client";
import { useState } from "react";
import { api, rupees, type Cart, type OrderInfo, type Preview } from "@/lib/client";

const STAGES = [["PLACED", "Placed"], ["ACCEPTED", "Accepted"], ["PREPARING", "Preparing"], ["OUT_FOR_DELIVERY", "On the way"], ["DELIVERED", "Delivered"]] as const;

export function Lines({ items }: { items: { dish_id: string; name: string; quantity: number; unit_price: number }[] }) {
  return (
    <ul className="grid gap-1.5">
      {items.map((i) => (
        <li key={i.dish_id} className="flex justify-between gap-4"><span>{i.quantity} × {i.name}</span><span className="tabular-nums">{rupees(i.unit_price * i.quantity)}</span></li>
      ))}
    </ul>
  );
}

export function PreviewCard({ preview, live, onSay, busy }: { preview: Preview; live: boolean; onSay: (t: string) => void; busy: boolean }) {
  return (
    <section aria-label="Order preview" className="rounded-xl border border-line bg-panel p-4">
      <p className="font-display text-lg font-bold">{preview.restaurant?.name}</p>
      <p className="mb-3 text-sm text-soft">About {preview.eta_minutes} min to {preview.delivery_address}</p>
      <Lines items={preview.items} />
      <p className="mt-3 flex justify-between border-t border-line pt-3 font-semibold"><span>Total</span><span className="tabular-nums">{rupees(preview.total)}</span></p>
      {preview.requires_high_value_confirmation && <p className="mt-2 text-sm font-medium text-chili">Above ₹2,000, so Genie will ask you twice.</p>}
      {preview.over_default_budget && <p className="mt-2 text-sm text-soft">Over your usual {rupees(preview.default_budget)}.</p>}
      {live && (
        <div className="mt-4 flex flex-wrap gap-2">
          <button className="btn-main" disabled={busy} onClick={() => onSay("Yes, place the order")}>Yes, place the order</button>
          <button className="btn-quiet" disabled={busy} onClick={() => onSay("No, not yet")}>Not yet</button>
        </div>
      )}
    </section>
  );
}

export function OrderCard({ order }: { order: OrderInfo }) {
  const [error, setError] = useState("");
  const at = STAGES.findIndex(([s]) => s === order.status);
  return (
    <section aria-label={`Order from ${order.restaurant}`} className="rounded-xl border border-line bg-panel p-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="font-display text-lg font-bold">{order.restaurant}</p><p className="tabular-nums">{rupees(order.total)}</p>
      </div>
      <p role="status" className="font-medium text-leaf">{order.status === "CANCELLED" ? "Cancelled" : STAGES[at]?.[1]}</p>
      {order.status !== "CANCELLED" && (
        <ol className="mt-3 grid grid-cols-5 gap-1.5" aria-label="Progress">
          {STAGES.map(([s, label], i) => (
            <li key={s} className="grid gap-1 text-xs text-soft"><span className={`h-1.5 rounded-full ${i <= at ? "bg-leaf" : "bg-line"}`} /><span className={i === at ? "font-semibold text-ink" : ""}>{label}</span></li>
          ))}
        </ol>
      )}
      {order.can_cancel && <button className="btn-quiet mt-3" onClick={() => api(`/api/orders/${order.order_id}/cancel`, "POST").then(() => setError(""), (e) => setError(e.message))}>Cancel order</button>}
      {error && <p role="alert" className="mt-2 text-sm text-chili">{error}</p>}
    </section>
  );
}

export function CartPanel({ cart, onCart, onSay, busy }: { cart: Cart | null; onCart: (c: Cart) => void; onSay: (t: string) => void; busy: boolean }) {
  const [error, setError] = useState("");
  const change = (dish_id: string, quantity: number) =>
    api<Cart>("/api/cart", "POST", { dish_id, quantity, mode: "set" }).then((c) => { setError(""); onCart(c); }, (e) => setError(e.message));
  return (
    <section aria-label="Cart" className="rounded-2xl border border-line bg-panel p-4">
      <h2 className="font-display text-xl font-bold">Cart</h2>
      {!cart?.items.length ? <p className="mt-2 text-soft">Nothing here yet. Tell Genie what you feel like.</p> : (
        <>
          <p className="text-sm text-soft">{cart.restaurant?.name}, about {cart.eta_minutes} min</p>
          <ul className="mt-3 grid gap-3">
            {cart.items.map((i) => (
              <li key={i.dish_id} className="grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1">
                <span className="font-medium">{i.name}</span><span className="tabular-nums">{rupees(i.line_total)}</span>
                <span className="flex items-center gap-1">
                  <button className="btn-quiet min-w-10 px-0" aria-label={`One less ${i.name}`} onClick={() => change(i.dish_id, i.quantity - 1)}>−</button>
                  <span className="min-w-8 text-center tabular-nums">{i.quantity}</span>
                  <button className="btn-quiet min-w-10 px-0" aria-label={`One more ${i.name}`} onClick={() => change(i.dish_id, i.quantity + 1)}>+</button>
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-4 flex justify-between border-t border-line pt-3 text-lg font-semibold"><span>Total</span><span className="tabular-nums">{rupees(cart.total)}</span></p>
          {cart.over_default_budget && <p className="text-sm text-soft">Over your usual {rupees(cart.default_budget)}.</p>}
          <button className="btn-main mt-3 w-full" disabled={busy} onClick={() => onSay("Show me the order preview")}>Preview order</button>
        </>
      )}
      {error && <p role="alert" className="mt-2 text-sm text-chili">{error}</p>}
    </section>
  );
}

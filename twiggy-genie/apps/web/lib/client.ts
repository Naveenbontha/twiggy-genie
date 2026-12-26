import type { cartView, previewOrder, publicProfile, trackOrder, usuals } from "@twiggy/core";

// Type-only imports: no server code reaches the browser.
export type Profile = ReturnType<typeof publicProfile>;
export type Cart = ReturnType<typeof cartView>;
export type Preview = Awaited<ReturnType<typeof previewOrder>>;
export type OrderInfo = Awaited<ReturnType<typeof trackOrder>>;
export type Usual = Awaited<ReturnType<typeof usuals>>[number];

export const rupees = (n: number) => `₹${n.toLocaleString("en-IN")}`;

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  const res = await fetch(path, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new Error(json?.error?.message ?? "Something went wrong. Please try again.");
  return json as T;
}

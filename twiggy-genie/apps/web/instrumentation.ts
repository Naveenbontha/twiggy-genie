/** Long-lived servers push orders along in the background. On serverless, reads do it. */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs" || process.env.VERCEL) return;
  const { advanceAllOrders, getDb } = await import("@twiggy/core");
  setInterval(() => void getDb().then(advanceAllOrders).catch((e) => console.error("Order simulator:", e)), 5000).unref();
}

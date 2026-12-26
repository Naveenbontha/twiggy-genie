"use client";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type DynamicToolUIPart, type UIMessage } from "ai";
import { useEffect, useRef, useState } from "react";
import Markdown from "react-markdown";
import { api, type Cart, type OrderInfo, type Preview, type Profile, type Usual } from "@/lib/client";
import { useVoice } from "@/lib/use-voice";
import { CartPanel, OrderCard, PreviewCard } from "./cards";
import { ConnectDialog, ProfileDialog } from "./settings";
import { ToolTrace } from "./tool-trace";

const BY_TIME: [number, string[]][] = [
  [11, ["Breakfast under ₹150, quick", "Something light and not spicy", "Kuch garam nashta mangwa do"]],
  [16, ["A filling lunch thali", "Something spicy under ₹300 in 30 minutes", "Biryani for two"]],
  [19, ["An evening snack under ₹200", "Something sweet", "Chai ke saath kuch snacks"]],
  [24, ["Dinner under ₹400 in 40 minutes", "Best rated place near me", "Kuch halka khana, kam masala"]],
];
const chat = new DefaultChatTransport({ api: "/api/chat" });

/** Cart and orders pushed by the server, including changes made from other assistants. */
function useLiveState() {
  const [cart, setCart] = useState<Cart | null>(null);
  const [orders, setOrders] = useState<OrderInfo[]>([]);
  useEffect(() => {
    let source: EventSource | null = null;
    const sync = () => {
      if (document.hidden) { source?.close(); source = null; return; }
      if (source) return;
      source = new EventSource("/api/events");
      source.addEventListener("state", (e) => { const s = JSON.parse((e as MessageEvent).data); setCart(s.cart); setOrders(s.orders); });
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => { document.removeEventListener("visibilitychange", sync); source?.close(); };
  }, []);
  return { cart, setCart, orders };
}

export function Workspace({ profile: initial, usuals, cities }: { profile: Profile; usuals: Usual[]; cities: string[] }) {
  const [profile, setProfile] = useState(initial);
  const [dialog, setDialog] = useState<"profile" | "connect" | null>(null);
  const [draft, setDraft] = useState("");
  const [ideas, setIdeas] = useState<string[]>([]);
  const { cart, setCart, orders } = useLiveState();
  const spoken = useRef(false);
  const end = useRef<HTMLDivElement>(null);

  const { messages, sendMessage, status, error, stop, regenerate } = useChat({
    transport: chat,
    onFinish: ({ message }) => { if (spoken.current) voice.speak(message.parts.map((p) => (p.type === "text" ? p.text : "")).join(" ")); },
  });
  const busy = status === "submitted" || status === "streaming";
  const say = (text: string, byVoice = false) => {
    if (!text.trim() || busy) return;
    spoken.current = byVoice;
    void sendMessage({ text: text.trim() });
    setDraft("");
  };
  const voice = useVoice((text) => say(text, true));

  // Chosen in the browser, because the greeting depends on the visitor's clock.
  useEffect(() => { setIdeas(BY_TIME.find(([until]) => new Date().getHours() < until)![1]); }, []);
  useEffect(() => { end.current?.scrollIntoView({ block: "end" }); }, [messages, status]);

  // The cart shows a tool's result the moment it streams in, ahead of the next push.
  const last = messages.at(-1);
  const lastCart = last?.role === "assistant"
    ? last.parts.findLast((p): p is DynamicToolUIPart => p.type === "dynamic-tool" && ["add_to_cart", "view_cart"].includes(p.toolName) && p.state === "output-available") : undefined;
  useEffect(() => {
    const output = lastCart?.state === "output-available" ? (lastCart.output as Cart & { error?: unknown }) : null;
    if (output && !output.error) setCart(output);
  }, [lastCart?.toolCallId, setCart]);

  const active = orders.filter((o) => o.status !== "DELIVERED" && o.status !== "CANCELLED");
  const usual = usuals[0];

  return (
    <div className="mx-auto grid h-dvh max-w-7xl grid-rows-[auto_1fr] px-3 sm:px-5">
      <header className="flex items-center justify-between gap-3 border-b border-line py-3">
        <div className="min-w-0">
          <p className="font-display text-xl font-bold text-leaf">Twiggy Genie</p>
          <p className="truncate text-sm text-soft">{profile.city}, {profile.diet}{profile.allergens.length > 0 && `, no ${profile.allergens.join(", ").replaceAll("_", " ")}`}</p>
        </div>
        <nav className="flex shrink-0 gap-2 text-sm">
          <button className="btn-quiet max-sm:hidden" onClick={() => setDialog("connect")}>Use in Claude</button>
          <button className="btn-quiet px-3" onClick={() => setDialog("profile")}>Profile</button>
          <button className="btn-quiet px-3" onClick={() => api("/api/auth/logout", "POST").then(() => location.reload())}>Log out</button>
        </nav>
      </header>

      <div className="grid min-h-0 gap-5 max-lg:grid-rows-[1fr_auto] lg:grid-cols-[1fr_22rem]">
        <main className="grid min-h-0 grid-rows-[1fr_auto]">
          <div className="min-h-0 overflow-y-auto py-5" aria-live="polite" aria-busy={busy}>
            <div className="mx-auto grid max-w-2xl gap-5">
              {!messages.length && (
                <div className="pt-6 sm:pt-14">
                  <h1 className="font-display text-3xl font-bold text-balance sm:text-4xl">What do you feel like{profile.name && `, ${profile.name.split(" ")[0]}`}?</h1>
                  <p className="mt-2 text-soft">English or Hinglish both work. Nothing is ordered until you say yes.</p>
                  <div className="mt-6 flex flex-wrap gap-2">
                    {usual && <button className="btn-quiet border-leaf" onClick={() => say(`My usual from ${usual.restaurant}`)}>Your usual from {usual.restaurant}?</button>}
                    {ideas.map((i) => <button key={i} className="btn-quiet text-left" onClick={() => say(i)}>{i}</button>)}
                  </div>
                </div>
              )}
              {messages.map((m) => <Message key={m.id} message={m} isLast={m === last} orders={orders} onSay={say} busy={busy} />)}
              {status === "submitted" && <p className="thinking text-2xl leading-none text-soft" aria-label="Genie is thinking"><span>•</span><span>•</span><span>•</span></p>}
              {error && <div role="alert" className="flex flex-wrap items-center gap-3 text-chili"><span>Genie could not reply. Nothing new was ordered.</span><button className="btn-quiet" onClick={() => void regenerate()}>Try again</button></div>}
              <div ref={end} />
            </div>
          </div>
          <form className="mx-auto w-full max-w-2xl pb-4" onSubmit={(e) => { e.preventDefault(); say(draft); }}>
            <div className="flex gap-2 rounded-2xl border border-line bg-panel p-2 focus-within:border-leaf">
              <input value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Message Genie" placeholder={voice.listening ? "Listening" : "Spicy paneer under ₹300, in 30 minutes"} className="min-w-0 flex-1 bg-transparent px-2 text-base outline-none placeholder:text-soft" maxLength={1000} />
              {voice.supported && <button type="button" className={voice.listening ? "btn bg-mango px-3 text-black" : "btn-quiet px-3"} aria-pressed={voice.listening} onClick={voice.toggle}>{voice.listening ? "Stop" : "Speak"}</button>}
              {busy ? <button type="button" className="btn-main" onClick={() => void stop()}>Stop</button> : <button className="btn-main" disabled={!draft.trim()}>Send</button>}
            </div>
            {voice.error && <p role="alert" className="mt-1 text-sm text-chili">{voice.error}</p>}
          </form>
        </main>

        <aside className="grid min-h-0 content-start gap-4 overflow-y-auto max-lg:max-h-[45dvh] max-lg:pb-3 lg:py-5">
          <details className="lg:hidden rounded-2xl border border-line bg-panel">
            <summary className="flex min-h-11 cursor-pointer items-center px-4 font-medium">Cart: {cart?.item_count ? `${cart.item_count} ${cart.item_count === 1 ? "item" : "items"}, ₹${cart.total}` : "empty"}{active[0] && ` · Order ${active[0].status.toLowerCase().replaceAll("_", " ")}`}</summary>
            <div className="grid gap-3 p-2"><CartPanel cart={cart} onCart={setCart} onSay={say} busy={busy} />{active.map((o) => <OrderCard key={o.order_id} order={o} />)}</div>
          </details>
          <div className="grid gap-4 max-lg:hidden">
            <CartPanel cart={cart} onCart={setCart} onSay={say} busy={busy} />
            {active.map((o) => <OrderCard key={o.order_id} order={o} />)}
          </div>
        </aside>
      </div>

      {dialog === "profile" && <ProfileDialog profile={profile} cities={cities} onClose={() => setDialog(null)} onSaved={(p) => { setProfile(p); setDialog(null); }} />}
      {dialog === "connect" && <ConnectDialog onClose={() => setDialog(null)} />}
    </div>
  );
}

function Message({ message, isLast, orders, onSay, busy }: { message: UIMessage; isLast: boolean; orders: OrderInfo[]; onSay: (t: string) => void; busy: boolean }) {
  const text = message.parts.map((p) => (p.type === "text" ? p.text : "")).filter(Boolean).join("\n\n");
  if (message.role === "user") return <p className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-leaf px-4 py-2.5 whitespace-pre-wrap text-leaf-ink">{text}</p>;
  const calls = message.parts.filter((p): p is DynamicToolUIPart => p.type === "dynamic-tool");
  const good = <T,>(name: string) => {
    const p = calls.findLast((c) => c.toolName === name && c.state === "output-available");
    const out = p?.state === "output-available" ? (p.output as T & { error?: unknown }) : undefined;
    return out && !out.error ? out : undefined;
  };
  const preview = good<Preview>("preview_order");
  const placed = good<OrderInfo>("place_order");
  return (
    <article className="grid gap-3">
      {calls.length > 0 && <ToolTrace parts={calls} />}
      {text && <div className="reply leading-relaxed"><Markdown disallowedElements={["img", "a"]} unwrapDisallowed>{text}</Markdown></div>}
      {preview && !placed && <PreviewCard preview={preview} live={isLast} onSay={onSay} busy={busy} />}
      {placed && <OrderCard order={orders.find((o) => o.order_id === placed.order_id) ?? placed} />}
    </article>
  );
}

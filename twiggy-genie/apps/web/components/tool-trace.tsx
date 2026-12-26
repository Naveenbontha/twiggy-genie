"use client";
import type { DynamicToolUIPart } from "ai";

/** One plain sentence per call; the raw input and output are a click away. */
function summary(p: DynamicToolUIPart): string {
  const i = (p.input ?? {}) as Record<string, any>;
  const o = (p.state === "output-available" ? p.output : undefined) as Record<string, any> | undefined;
  if (p.state === "output-error") return "Failed";
  if (!o) return "Working";
  if (o.error) return `Refused: ${String(o.error.code).toLowerCase().replaceAll("_", " ")}`;
  switch (p.toolName) {
    case "search_restaurants": {
      const filters = Object.entries(i).filter(([k]) => k !== "limit").map(([k, v]) => (k === "query" ? `“${v}”` : `${k.replaceAll("_", " ")} ${v}`)).join(", ");
      return `${o.total_matches} ${o.total_matches === 1 ? "place" : "places"} found${filters ? ` for ${filters}` : ""}`;
    }
    case "get_menu": return `${o.dishes.length} dishes at ${o.restaurant.name}`;
    case "add_to_cart": case "view_cart": return `${o.item_count} in cart, ₹${o.total}`;
    case "preview_order": return `₹${o.total}, waiting for your yes`;
    default: return String(o.status ?? "Done").toLowerCase().replaceAll("_", " ");
  }
}

export function ToolTrace({ parts }: { parts: DynamicToolUIPart[] }) {
  const running = parts.some((p) => p.state === "input-streaming" || p.state === "input-available");
  return (
    <details className="group rounded-xl border border-line bg-panel text-sm">
      <summary className="flex min-h-10 cursor-pointer items-center gap-2 px-3 text-soft">
        <span aria-hidden className={`size-2 rounded-full ${running ? "bg-mango" : "bg-leaf"}`} />
        {running ? "Genie is working" : `${parts.length} ${parts.length === 1 ? "step" : "steps"}`}: {parts.at(-1)!.toolName}
      </summary>
      <ol className="grid gap-2 border-t border-line p-3">
        {parts.map((p) => (
          <li key={p.toolCallId}>
            <details>
              <summary className="cursor-pointer"><code className="font-semibold">{p.toolName}</code> <span className="text-soft">{summary(p)}</span></summary>
              <pre className="mt-2 max-h-72 overflow-auto rounded-lg bg-page p-3 text-xs">{JSON.stringify({ input: p.input, output: p.state === "output-available" ? p.output : p.errorText }, null, 2)}</pre>
            </details>
          </li>
        ))}
      </ol>
    </details>
  );
}

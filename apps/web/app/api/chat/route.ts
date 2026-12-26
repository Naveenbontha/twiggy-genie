import { createUIMessageStreamResponse, safeValidateUIMessages } from "ai";
import { AppError } from "@twiggy/core";
import { runGenie } from "@/lib/genie/agent";
import { modelChain } from "@/lib/genie/model";
import { userRoute } from "@/lib/http";

export const maxDuration = 60;
const MAX_BODY = 400_000;
const MAX_MESSAGES = 60;

export const POST = userRoute(async (req, { db, user }) => {
  const raw = await req.text();
  if (raw.length > MAX_BODY) throw new AppError("VALIDATION_ERROR", "This conversation is too long. Start a new chat.");
  let messages: unknown;
  try { messages = JSON.parse(raw).messages; } catch { throw new AppError("VALIDATION_ERROR", "The request body must be JSON."); }
  const valid = await safeValidateUIMessages({ messages });
  if (!valid.success || valid.data.at(-1)?.role !== "user") throw new AppError("VALIDATION_ERROR", "messages must be a chat that ends with a user message.");
  const recent = valid.data.slice(-MAX_MESSAGES);
  while (recent[0]?.role !== "user") recent.shift();
  return createUIMessageStreamResponse({ stream: await runGenie({ db, user, messages: recent, models: modelChain(), signal: req.signal }) });
});

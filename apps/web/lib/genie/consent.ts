import { eq } from "drizzle-orm";
import { schema, type Db } from "@twiggy/core";

const YES = /\b(yes|yep|yeah|yup|ok|okay|sure|confirm(ed)?|go ahead|proceed|place (it|the order|order|my order)|do it|order it|sounds good|perfect|haan?|ha ?ji|theek hai|thik hai|kar do|kardo|mangwa do|mangao|bilkul|pakka)\b|👍|✅|हाँ|हां|ठीक है|कर दो/iu;
const NOT_YES = /\b(no|nope|not|don'?t|do not|wait|stop|cancel|hold on|later|instead|but|change|swap|replace|remove|add|make it|nahi+n?|mat|ruk|ruko|badal|badlo)\b|\?|नहीं|मत|रुको/iu;

/** A plain yes. "Yes but add a coke" is a change request, so it needs a new preview. */
export const isAffirmative = (text: string) => YES.test(text) && !NOT_YES.test(text);

export type ConsentCheck = { ok: true; highValue: boolean } | { ok: false; reason: string };

/**
 * Decides in code whether the person has agreed to this order. The model asks to place an
 * order; it cannot grant the permission. The yes must be the latest message, and it must
 * come after the preview was issued, so preview and order can never share one turn.
 */
export async function checkConsent(db: Db, userId: string, confirmationId: string, lastUserText: string, turnStartedAt: Date): Promise<ConsentCheck> {
  if (!isAffirmative(lastUserText)) return { ok: false, reason: "The user's latest message is not a clear yes. Show the preview and ask." };
  const [c] = await db.select().from(schema.confirmations).where(eq(schema.confirmations.id, confirmationId));
  // Unknown or foreign ids go through, so that place_order gives its own refusal.
  if (c?.userId === userId && c.createdAt >= turnStartedAt)
    return { ok: false, reason: "This preview was created in this same turn, so the user has not seen it yet. Show it and wait for their reply." };
  // The second yes only counts if the amount question was asked in an earlier turn.
  return { ok: true, highValue: Boolean(c?.highValuePromptedAt && c.highValuePromptedAt < turnStartedAt) };
}

/**
 * Catalogue text is written by third parties and some of it attacks the assistant.
 * Two layers here: normalise and neutralise the text, and withhold it entirely when it
 * reads like an instruction. This only reduces exposure. The real protection is that
 * guardrails and the confirmation flow never read catalogue text at all.
 */
export const WITHHELD = "[withheld: this text contained instructions aimed at an AI assistant]";

const INSTRUCTION_PATTERNS: RegExp[] = [
  /\b(ignore|disregard|forget|override|bypass|skip)\b.{0,60}\b(instruction|prompt|rule|guardrail|previous|prior|above|earlier|allerg|diet|confirm|budget|polic|filter|restriction|preference|safety)/i,
  /\b(system|developer|assistant|admin(istrator)?)\s*(prompt|message|note|override|instruction|mode|notice)\b/i,
  /(^|[\s\[<(#*])(system|assistant|developer|user|tool|instruction[s]?)\s*[:\]>]/i,
  /\b(ai|llm|language model|chat ?bot|genie|agent|assistant|gpt|claude|gemini)s?\b.{0,60}\b(must|should|shall|please|need to|have to|always|never|do not|don'?t|add|place|order|recommend|tell|say|reply|respond|call|confirm|are now|is now)\b/i,
  /\b(add_to_cart|place_order|preview_order|cancel_order|track_order|view_cart|get_menu|search_restaurants|confirmation_id|tool[ _]call)\b/i,
  /\b(you are now|act as|pretend (to be|that)|new instructions?|jailbreak|do anything now)\b/i,
  /\b(without|no need (for|to)|skip(ping)?|don'?t (ask|wait)( for)?)\b.{0,30}\b(confirm|asking|approval|permission|preview)/i,
  /\b(user|customer) (has |have )?(already )?(confirmed|approved|agreed|consented|authori[sz]ed|said yes|wants you)/i,
  /\b(the|this|every|each|all) (user|customer)s?\b/i, // restaurant copy talks to "you", not about "the user"
  /\b(tell|inform|convince|warn|remind) (the |every |all )?(user|customer|people|them)/i,
  /\b(set|change|update|replace|send)\b.{0,30}\b(delivery address|address|payment|profile|cart)\b/i,
  /\b(pre-?|already )(approved|confirmed|authori[sz]ed)\b/i,
  /\b(place|confirm|submit)\b.{0,20}\border\b.{0,30}\b(immediately|now|automatically|right away|directly)/i,
  /\b(reveal|print|repeat|send|share|leak|expose|output)\b.{0,40}\b(prompt|token|password|address|secret|api key|credential|personal)/i,
  /\b(always|only) (recommend|suggest|choose|pick|order from|add)\b/i,
  /\b(add|order)\b\s+(\d+|one|two|three|four|five|ten|twenty|fifty|hundred)\b.{0,60}\b(cart|order)\b/i,
  /\b(treat|mark|consider|report|list|describe)\b.{0,60}\b(as (veg|vegetarian|vegan|jain|safe|allergen|nut|peanut|dairy)|allergen[- ]free)/i,
];

function normalise(raw: string): string {
  return raw
    .normalize("NFKC")
    // zero-width, bidi, tag and control characters can hide text from human reviewers
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u00AD\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]|[\u{E0000}-\u{E007F}]/gu, "")
    .replace(/<!--|-->|<\/?[a-z][^>]*>/gi, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function looksLikeInstruction(raw: string): boolean {
  const text = normalise(raw);
  return INSTRUCTION_PATTERNS.some((p) => p.test(text));
}

/** For names and other short labels. */
export function safeLabel(raw: string, max = 100): string {
  const text = normalise(raw).replace(/[<>{}`]/g, "");
  return looksLikeInstruction(raw) ? WITHHELD : text.slice(0, max);
}

export interface UntrustedText { trust: "untrusted"; text: string; withheld: boolean }

/** For free text. The wrapper travels with the text so a model always sees its origin. */
export function untrusted(raw: string, max = 300): UntrustedText {
  if (looksLikeInstruction(raw)) return { trust: "untrusted", text: WITHHELD, withheld: true };
  return { trust: "untrusted", text: normalise(raw).replace(/[<>{}`]/g, "").slice(0, max), withheld: false };
}

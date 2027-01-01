import { contact } from "@/content/contact";
import { profile } from "@/content/profile";

// Sends a visitor's message to Aditya (content/contact.ts says how). Nothing is kept here.

export type Message = { name: string; email: string; text: string; /** the hidden box only bots tick */ trap?: boolean };

/** sent; or why not: no network, too many just now, or the service said no */
export type Outcome = "sent" | "offline" | "busy" | "refused";

const TIMEOUT = 15000;

const key = () => {
  // dev: the review scripts set a key of their own, or "" for none (and answer for the service themselves)
  if (process.env.NODE_ENV !== "production" && typeof window !== "undefined") {
    const k = (window as unknown as { __contactKey?: string }).__contactKey;
    if (k !== undefined) return k;
  }
  return contact.key;
};

/** whether the form can send by itself; if not, it hands the message to the visitor's mail app */
export const canSend = () => key() !== "";

export async function sendMessage(m: Message): Promise<Outcome> {
  try {
    const res = await fetch(contact.endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        access_key: key(),
        subject: `${contact.subject}: ${m.name}`,
        from_name: m.name,
        name: m.name,
        email: m.email,
        message: m.text,
        botcheck: m.trap ?? false,
      }),
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (res.status === 429) return "busy";
    const body = (await res.json().catch(() => null)) as { success?: boolean } | null;
    return res.ok && body?.success ? "sent" : "refused";
  } catch {
    return "offline";
  }
}

/** the same message as a mail in the visitor's own app: the way out whenever sending fails */
export function mailTo(m?: Message) {
  if (!m || !m.text) return `mailto:${profile.email}`;
  const sign = [m.name, m.email].filter(Boolean).join(", ");
  // mail wants its line breaks as CR LF
  const body = (sign ? `${m.text}\n\n${sign}` : m.text).replace(/\r?\n/g, "\r\n");
  const q = `subject=${encodeURIComponent(contact.subject)}&body=${encodeURIComponent(body)}`;
  return `mailto:${profile.email}?${q}`;
}

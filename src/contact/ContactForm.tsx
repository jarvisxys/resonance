"use client";

import { useEffect, useId, useRef, useState } from "react";
import { contact } from "@/content/contact";
import { profile } from "@/content/profile";
import { canSend, mailTo, sendMessage, type Message, type Outcome } from "./send";
import base from "./contact.module.css";

// The message form, shared by /lite (skin "paper") and the message desk in the Comms Array (skin
// "glass", hud/CommsHud.tsx). What has been written stays in the fields when sending fails, and the
// same message can always go through the visitor's own mail app.

export type FormStage = "write" | "sending" | "sent";

const WHY: Record<Exclude<Outcome, "sent">, string> = {
  offline: "It did not go through. Check your connection and try again.",
  busy: "Too many messages just now. Wait a minute and try again.",
  refused: "The mail service turned it down.",
};

export function ContactForm({
  skin,
  onDraft,
  onStage,
  autoFocus = false,
}: {
  skin: "paper" | "glass";
  /** every change to the message, as it is typed */
  onDraft?: (text: string) => void;
  onStage?: (stage: FormStage) => void;
  autoFocus?: boolean;
}) {
  const id = useId();
  const [m, setM] = useState<Message>({ name: "", email: "", text: "", trap: false });
  const [stage, setStage] = useState<FormStage>("write");
  const [problem, setProblem] = useState<string | null>(null);
  const text = useRef<HTMLTextAreaElement>(null);
  const done = useRef<HTMLParagraphElement>(null);

  useEffect(() => {
    if (autoFocus) text.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  useEffect(() => {
    if (stage === "sent") done.current?.focus({ preventScroll: true });
  }, [stage]);

  const go = (s: FormStage) => {
    setStage(s);
    onStage?.(s);
  };
  const put = (part: Partial<Message>) => {
    setM((old) => ({ ...old, ...part }));
    if (part.text !== undefined) onDraft?.(part.text);
  };

  const submit = async () => {
    if (stage === "sending") return;
    const clean = { ...m, name: m.name.trim(), email: m.email.trim(), text: m.text.trim() };
    if (!clean.text) {
      setProblem("Write a few words first.");
      text.current?.focus();
      return;
    }
    setProblem(null);
    if (!canSend()) {
      window.location.href = mailTo(clean);
      return;
    }
    go("sending");
    const how = await sendMessage(clean);
    if (how === "sent") {
      go("sent");
      return;
    }
    setProblem(WHY[how]);
    go("write");
  };

  if (stage === "sent") {
    return (
      <div className={base.form} data-skin={skin}>
        <p className={base.sent} ref={done} tabIndex={-1} role="status">
          Message sent to {profile.name.split(" ")[0]}. The reply will come to {m.email.trim()}.
        </p>
        <button
          type="button"
          className={base.quiet}
          onClick={() => {
            put({ text: "" });
            go("write");
          }}
        >
          Write another
        </button>
      </div>
    );
  }

  const busy = stage === "sending";
  return (
    <form
      className={base.form}
      data-skin={skin}
      aria-busy={busy}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <label htmlFor={`${id}t`}>Message</label>
      <textarea
        id={`${id}t`}
        ref={text}
        name="message"
        rows={5}
        required
        maxLength={contact.max.text}
        value={m.text}
        readOnly={busy}
        onChange={(e) => put({ text: e.target.value })}
      />
      <div className={base.pair}>
        <div>
          <label htmlFor={`${id}n`}>Your name</label>
          <input id={`${id}n`} name="name" autoComplete="name" required maxLength={contact.max.name} value={m.name} readOnly={busy} onChange={(e) => put({ name: e.target.value })} />
        </div>
        <div>
          <label htmlFor={`${id}e`}>Your email</label>
          <input id={`${id}e`} name="email" type="email" autoComplete="email" required value={m.email} readOnly={busy} onChange={(e) => put({ email: e.target.value })} />
        </div>
      </div>
      <input className={base.trap} type="checkbox" name="botcheck" tabIndex={-1} aria-hidden="true" checked={m.trap} onChange={(e) => put({ trap: e.target.checked })} />
      {problem && (
        <p className={base.problem} role="alert">
          {problem} {m.text.trim() && <a href={mailTo(m)}>Send it from my mail app</a>}
        </p>
      )}
      <button type="submit" className={base.send} disabled={busy}>
        {busy ? "Sending" : "Send message"}
      </button>
    </form>
  );
}

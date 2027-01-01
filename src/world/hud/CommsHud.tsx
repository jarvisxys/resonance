"use client";

import { useEffect } from "react";
import { profile } from "@/content/profile";
import { ContactForm } from "@/contact/ContactForm";
import { mailTo } from "@/contact/send";
import { closeDesk, openDesk, stroke, useComms } from "../comms/state";
import prompt from "./linePrompt.module.css";
import styles from "./foundry.module.css";
import own from "./comms.module.css";

/** what a change in a field was, as a key */
const keyOf = (e: InputEvent) => e.data?.slice(-1) ?? (e.inputType?.startsWith("delete") ? "\b" : e.inputType === "insertLineBreak" ? "\n" : " ");

// The message desk's cue and card. Near it: "Write to Aditya". Open: the form beside the framed desk,
// Esc (from inside a field too) or the button to step back. While the message flies to Earth the card
// steps aside (it stays mounted: the form is still sending), and comes back with how it went.

export function CommsHud() {
  const hit = useComms((s) => s.prompt);
  const focus = useComms((s) => s.focus);
  const away = useComms((s) => s.away);
  const first = profile.name.split(" ")[0];

  useEffect(() => {
    if (!focus) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== "Escape") return;
      e.preventDefault();
      closeDesk();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [focus]);

  if (focus) {
    return (
      <aside className={`${styles.card} ${own.card}`} data-away={away || undefined} inert={away} role="dialog" aria-label={`Write to ${first}`} onInput={(e) => stroke(keyOf(e.nativeEvent as InputEvent))}>
        <p className={styles.kicker}>Comms Array · contact</p>
        <h2 className={styles.title}>Write to {first}</h2>
        <ContactForm
          skin="glass"
          autoFocus
          onDraft={(draft) => useComms.setState({ draft })}
          onStage={(stage) => useComms.setState({ stage })}
        />
        <p className={styles.links}>
          <a href={mailTo()} style={{ textTransform: "none" }}>
            {profile.email}
          </a>
        </p>
        <div className={styles.controls}>
          <button type="button" className={styles.back} onClick={closeDesk}>
            <kbd>Esc</kbd> Back
          </button>
        </div>
      </aside>
    );
  }

  if (!hit) return null;
  return (
    <div className={prompt.wrap}>
      <button type="button" className={prompt.prompt} onClick={openDesk}>
        <kbd className={prompt.key}>F</kbd>
        <span>
          Write to {first}
          <span className={prompt.where}> · Message desk</span>
        </span>
      </button>
    </div>
  );
}

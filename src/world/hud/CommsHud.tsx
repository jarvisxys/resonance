"use client";

import { useEffect } from "react";
import { profile } from "@/content/profile";
import { ContactForm } from "@/contact/ContactForm";
import { mailTo } from "@/contact/send";
import { closeDesk, openDesk, stroke, toDesk, useComms } from "../comms/state";
import prompt from "./linePrompt.module.css";
import styles from "./foundry.module.css";
import own from "./comms.module.css";

/** what a change in a field was, as a key */
const keyOf = (e: InputEvent) => e.data?.slice(-1) ?? (e.inputType?.startsWith("delete") ? "\b" : e.inputType === "insertLineBreak" ? "\n" : " ");

// The message desk's cue and card. Near it: "Write to Aditya". Opened, the card waits while the camera
// watches the antenna swing to Earth; any key or a tap goes straight on to the desk. Then the form
// beside the framed desk, Esc (from inside a field too) or the button to step back. While the message
// flies to Earth the card steps aside (it stays mounted: the form is still sending), and comes back
// with how it went.

export function CommsHud() {
  const hit = useComms((s) => s.prompt);
  const focus = useComms((s) => s.focus);
  const turning = useComms((s) => s.turning);
  const away = useComms((s) => s.away) || turning;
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

  useEffect(() => {
    if (!turning) return;
    const onKey = (e: KeyboardEvent) => {
      // (the F that opened it may still be held down)
      if (e.repeat || e.code === "Escape" || e.code === "Tab" || e.ctrlKey || e.metaKey || e.altKey) return;
      toDesk();
      // a letter is the start of the message: it goes into the field, which has the cursor by now
      if (e.key.length > 1 || e.key === " " || e.code === "KeyF") e.preventDefault();
    };
    // (at the end of the press: its start takes the cursor out of any field)
    const onTap = () => toDesk();
    window.addEventListener("keydown", onKey);
    window.addEventListener("click", onTap);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("click", onTap);
    };
  }, [turning]);

  if (focus) {
    return (
      <>
        {turning && (
          <p className={own.turning} role="status">
            <span>Antenna turning to Earth</span>
            <span className={own.skip}>
              <kbd className={own.key}>Any key</kbd>
              <kbd className={own.tap}>Tap</kbd> Write now
            </span>
          </p>
        )}
        <aside className={`${styles.card} ${own.card}`} data-away={away || undefined} inert={away} role="dialog" aria-label={`Write to ${first}`} onInput={(e) => stroke(keyOf(e.nativeEvent as InputEvent))}>
          <p className={styles.kicker}>Comms Array · contact</p>
          <h2 className={styles.title}>Write to {first}</h2>
          <ContactForm
            skin="glass"
            autoFocus={!turning}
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
      </>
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

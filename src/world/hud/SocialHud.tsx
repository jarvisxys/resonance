"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import { countOf, posts } from "@/content/posts";
import { PLATFORM, PLATFORM_OTHER } from "../social/config";
import { cardStep, closeView, goHome, pressPrompt, skipSocial, useSocial, viewStep } from "../social/state";
import prompt from "./linePrompt.module.css";
import styles from "./social.module.css";

// Aditya's social world's HUD. Flying in or home: an Esc button that skips ahead. Driving: where
// you are, the way home and the displays seen, the cue at a display ("View GitHub") or at the
// portal ("Back to the city"), the controls. Viewing a display: its card beside it, showing what
// the glass shows (the account, or one of its posts: title, lines, facts, tags); Open (Enter)
// opens it in a new tab, ← → (A D) for the next display, ↑ ↓ (W S) through its posts, Esc back.

const pad = (n: number) => String(n).padStart(2, "0");
const toneOf = (platform: string) => (PLATFORM[platform] ?? PLATFORM_OTHER).color;

/** what display i shows on card k: its account (no item), or one of its posts */
function shownOn(i: number, k: number) {
  const p = posts[i];
  const item = p && k > 0 ? (p.items?.[k - 1] ?? null) : null;
  return { p, item, href: item?.href ?? p?.href };
}

/** opens what a display shows (in the key or click handler itself, so no pop-up blocker stops it) */
function open(i: number, k: number) {
  const { href } = shownOn(i, k);
  if (href) window.open(href, "_blank", "noopener,noreferrer");
}

export function SocialHud() {
  const phase = useSocial((s) => s.phase);
  const hit = useSocial((s) => s.prompt);
  const viewing = useSocial((s) => s.viewing);
  const seen = useSocial((s) => s.seen);
  const card = useSocial((s) => s.card);
  const swipe = useRef(0);
  const total = posts.length;

  useEffect(() => {
    if (phase === "off") return;
    const onKey = (e: KeyboardEvent) => {
      if (phase === "trip" || phase === "home") {
        if (e.code !== "Escape") return;
        skipSocial();
      } else if (viewing !== null) {
        if (e.code === "Escape") closeView();
        else if (e.code === "ArrowRight" || e.code === "KeyD") viewStep(1);
        else if (e.code === "ArrowLeft" || e.code === "KeyA") viewStep(-1);
        else if (e.code === "ArrowDown" || e.code === "KeyS") cardStep(1);
        else if (e.code === "ArrowUp" || e.code === "KeyW") cardStep(-1);
        else if (e.code === "Enter") open(viewing, card);
        else return;
      } else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase, viewing, card]);

  if (phase === "off") return null;
  if (phase === "trip" || phase === "home")
    return (
      <button type="button" className={`${prompt.prompt} ${styles.skip}`} onClick={skipSocial}>
        <kbd className={prompt.key}>Esc</kbd>
        <span>Skip</span>
      </button>
    );

  const { p, item, href } = viewing !== null ? shownOn(viewing, card) : { p: null, item: null, href: undefined };
  const tone = p ? toneOf(p.platform) : "#a68cff";
  const n = p?.items?.length ?? 0;
  return (
    <>
      <p className={styles.where}>
        <span>Through the portal</span>
        <b>Aditya&apos;s social world</b>
      </p>
      <div className={styles.top} style={{ "--tone": "#a68cff" } as CSSProperties}>
        <span className={styles.seen} aria-label={`${seen.filter(Boolean).length} of ${total} displays viewed`}>
          {posts.map((q, k) => (
            <i key={k} data-on={seen[k] || undefined} style={{ "--tone": toneOf(q.platform) } as CSSProperties} />
          ))}
        </span>
        <button type="button" className={styles.home} onClick={goHome}>
          ↩ Back to the city
        </button>
      </div>

      {p && viewing !== null ? (
        <aside
          className={styles.card}
          style={{ "--tone": tone } as CSSProperties}
          role="dialog"
          aria-label={`${p.platform}: ${item?.title ?? p.title}`}
          onPointerDown={(e) => (swipe.current = e.clientX)}
          onPointerUp={(e) => {
            const dx = e.clientX - swipe.current;
            if (Math.abs(dx) > 50) viewStep(dx < 0 ? 1 : -1);
          }}
        >
          <p className={styles.kicker}>
            Social · display
            <span>
              {pad(viewing + 1)} / {pad(total)}
            </span>
          </p>
          <h2 className={styles.platform}>{p.platform}</h2>
          {p.handle && <p className={styles.handle}>{p.handle}</p>}
          {item ? (
            <div className={styles.item} aria-live="polite">
              <p className={styles.kicker}>
                {item.kind}
                <span>
                  {card} / {n}
                </span>
              </p>
              <h3 className={styles.itemTitle}>{item.title}</h3>
              <p className={styles.title}>{item.text}</p>
              {item.facts?.length ? (
                <ul className={styles.facts}>
                  {item.facts.map((f) => (
                    <li key={f}>{f}</li>
                  ))}
                </ul>
              ) : null}
              {item.tags?.length ? <p className={styles.tags}>{item.tags.join("  ")}</p> : null}
              <p className={styles.date}>{item.date}</p>
            </div>
          ) : (
            <>
              <p className={styles.title}>{p.title}</p>
              {n > 0 && <p className={styles.date}>{countOf(p)} on its glass · ↓ to read</p>}
            </>
          )}
          <a className={styles.open} href={href} target="_blank" rel="noopener noreferrer">
            {item ? `Open ${item.kind.toLowerCase()}` : `Open ${p.platform}`} ↗ <kbd>Enter</kbd>
          </a>
          <div className={styles.controls}>
            <button type="button" aria-label="Previous display" onClick={() => viewStep(-1)}>
              ←
            </button>
            <button type="button" aria-label="Next display" onClick={() => viewStep(1)}>
              →
            </button>
            {n > 0 && (
              <>
                <button type="button" aria-label="Previous post" onClick={() => cardStep(-1)}>
                  ↑
                </button>
                <button type="button" aria-label="Next post" onClick={() => cardStep(1)}>
                  ↓
                </button>
              </>
            )}
            <button type="button" className={styles.back} onClick={closeView}>
              <kbd>Esc</kbd> Back
            </button>
          </div>
        </aside>
      ) : (
        hit && (
          <div className={prompt.wrap}>
            <button type="button" className={prompt.prompt} onClick={hit.kind === "gate" ? goHome : pressPrompt}>
              <kbd className={prompt.key}>F</kbd>
              <span>
                {hit.kind === "gate" ? "Back to the city" : `View ${posts[hit.i]?.platform ?? ""}`}
                <span className={prompt.where}> · {hit.kind === "gate" ? "the portal" : "glass display"}</span>
              </span>
            </button>
          </div>
        )
      )}
      {!p && <p className={styles.hint}>WASD drive · drag to look · F at a display to view it</p>}
    </>
  );
}

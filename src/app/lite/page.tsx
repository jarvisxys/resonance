import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import {
  achievements,
  education,
  musicCredit,
  posts,
  profile,
  projects,
  research,
  thirdPartyCredits,
  robots,
  tracks,
} from "@/content";
import { signatureBot } from "@/content/probe";
import { ContactForm } from "@/contact/ContactForm";
import styles from "./lite.module.css";

export const metadata: Metadata = {
  title: `${profile.name} / Résumé`,
  description: `${profile.name}: ${profile.role}. Plain résumé version of the RESONANCE portfolio.`,
};

function Section({
  n,
  id,
  title,
  district,
  children,
}: {
  n: number;
  id: string;
  title: string;
  district: string;
  children: React.ReactNode;
}) {
  return (
    <section className={styles.section} aria-labelledby={`${id}-h`}>
      <p className={styles.label}>
        <span className={styles.num}>{String(n).padStart(2, "0")}</span>
        <span>{district}</span>
      </p>
      <h2 id={`${id}-h`} className={styles.h2}>
        {title}
      </h2>
      {children}
    </section>
  );
}

const yearRange = (start: number, end: number | "present") =>
  `${start} – ${end === "present" ? "present" : end}`;

export default function Lite() {
  return (
    <div className={styles.page}>
      <a className={styles.skip} href="#main">
        Skip to content
      </a>

      <header className={styles.header}>
        <p className={styles.kicker}>
          RESONANCE / résumé
          <Link href="/" className={styles.back}>
            Enter the ring
          </Link>
        </p>
        <h1 className={styles.name}>{profile.name}</h1>
        <p className={styles.role}>{profile.role}</p>
        <ul className={styles.contact} aria-label="Contact">
          <li>
            <a href={`mailto:${profile.email}`}>{profile.email}</a>
          </li>
          {profile.links.map((l) => (
            <li key={l.href}>
              <a href={l.href} rel="me noopener">
                {l.label}
              </a>
            </li>
          ))}
          <li className={styles.muted}>{profile.location}</li>
        </ul>
      </header>

      <main id="main">
        <Section n={1} id="about" title="About" district="Origin Quarters">
          <p className={styles.lead}>{profile.summary}</p>
        </Section>

        <Section n={2} id="research" title="Research" district="Signal Core">
          {research.map((p) => (
            <article key={p.title} className={styles.item}>
              <div className={styles.row}>
                <h3 className={styles.h3}>{p.title}</h3>
                <span className={styles.meta}>{p.year}</span>
              </div>
              <p className={styles.sub}>{p.venue}</p>
              <p>{p.summary}</p>
            </article>
          ))}
        </Section>

        <Section n={3} id="projects" title="Projects" district="Foundry Bays">
          {projects.map((p) => (
            <article key={p.title} className={styles.item}>
              <div className={styles.row}>
                <h3 className={styles.h3}>{p.title}</h3>
                <span className={styles.meta}>{p.year}</span>
              </div>
              {p.subtitle && <p className={styles.sub}>{p.subtitle}</p>}
              <p className={styles.sub}>{p.role}</p>
              <p>{p.summary}</p>
              {p.result && <p className={styles.sub}>{p.result}</p>}
              <p className={styles.tags}>{p.stack.join(" / ")}</p>
              {p.links.length > 0 && (
                <p className={styles.links}>
                  {p.links.map((l) => (
                    <a key={l.href} href={l.href}>
                      {l.label}
                    </a>
                  ))}
                </p>
              )}
            </article>
          ))}
        </Section>

        <Section n={4} id="robotics" title="Robotics" district="Assembly District">
          <figure className={styles.bot}>
            <Image
              className={styles.botImg}
              src="/images/lyra.webp"
              alt={`${signatureBot.name}, a small white robot with a screen face, headphones and a pink bow, balancing on one wheel`}
              width={640}
              height={800}
              sizes="(max-width: 600px) 40vw, 220px"
            />
            <figcaption className={styles.botText}>
              <p className={styles.botCall}>{signatureBot.callsign}</p>
              <h3 className={styles.botName}>{signatureBot.name}</h3>
              <p className={styles.sub}>{signatureBot.meaning}</p>
              {signatureBot.story.map((line) => (
                <p key={line}>{line}</p>
              ))}
              <p className={styles.botMaker}>{signatureBot.maker}</p>
            </figcaption>
          </figure>
          {robots.map((r) => (
            <article key={r.mark} className={styles.item}>
              <div className={styles.row}>
                <h3 className={styles.h3}>
                  <span className={styles.mark}>{r.mark}</span> {r.name}
                </h3>
                <span className={styles.meta}>{r.year}</span>
              </div>
              <p className={styles.sub}>{r.role}</p>
              <p>{r.task}</p>
            </article>
          ))}
        </Section>

        <Section n={5} id="achievements" title="Achievements" district="Archive Vault">
          <ul className={styles.list}>
            {achievements.map((a) => (
              <li key={a.title} className={styles.row}>
                <span>
                  {a.title}
                  <span className={styles.sub}> / {a.detail}</span>
                </span>
                <span className={styles.meta}>{a.year}</span>
              </li>
            ))}
          </ul>
        </Section>

        <Section n={6} id="education" title="Education" district="Academy Terraces">
          {education.map((e) => (
            <article key={e.institution} className={styles.item}>
              <div className={styles.row}>
                <h3 className={styles.h3}>{e.qualification}</h3>
                <span className={styles.meta}>{yearRange(e.start, e.end)}</span>
              </div>
              <p className={styles.sub}>{e.institution}</p>
              <p>{e.detail}</p>
            </article>
          ))}
        </Section>

        <Section n={7} id="posts" title="Posts" district="Broadcast Spire">
          <ul className={styles.list}>
            {posts.map((p) => (
              <li key={p.href + p.title} className={styles.row}>
                <a href={p.href}>
                  {p.platform}
                  {p.handle ? ` · ${p.handle}` : ""}
                </a>
                <span className={styles.meta}>{p.title}</span>
              </li>
            ))}
            {posts.flatMap((p) =>
              (p.items ?? []).map((it) => (
                <li key={it.href} className={styles.row}>
                  <a href={it.href}>{it.title}</a>
                  <span className={styles.meta}>
                    {p.platform} {it.kind.toLowerCase()} / {it.date}
                  </span>
                </li>
              )),
            )}
          </ul>
        </Section>

        <Section n={8} id="music" title="Music" district="Resonance Core">
          <ul className={styles.list}>
            {tracks.map((t) => (
              <li key={t.title} className={styles.row}>
                <span>{t.title}</span>
                <span className={styles.meta}>
                  {t.bpm} BPM / {t.key}
                </span>
              </li>
            ))}
          </ul>
          <p className={styles.sub}>{musicCredit}</p>
        </Section>

        <Section n={9} id="contact" title="Contact" district="Comms Array">
          <p>
            Email <a href={`mailto:${profile.email}`}>{profile.email}</a>, or write here.
          </p>
          <ContactForm skin="paper" />
        </Section>
      </main>

      <footer className={styles.footer}>
        <h2 className={styles.label}>Asset credits</h2>
        {thirdPartyCredits.length === 0 ? (
          <p className={styles.sub}>No third-party assets in use yet.</p>
        ) : (
          <ul className={styles.list}>
            {thirdPartyCredits.map((c) => (
              <li key={c.url}>
                <a href={c.url}>{c.asset}</a> by {c.author}, {c.source} ({c.licence})
              </li>
            ))}
          </ul>
        )}
        <p className={styles.sub}>Placeholder content, phase 0.</p>
      </footer>
    </div>
  );
}

/**
 * Speech in, recognised on the phone (prototype for #7). Instead of streaming the mic to
 * the server, Apple's on-device recogniser turns each phrase into text, and what you said
 * goes up as a typed message would once you have been quiet for the pause setting
 * (vad_silence_ms). Apple ends a phrase on any short pause, so phrases are held and joined
 * until then.
 *
 * No barge-in. Echo of the reply is dropped two ways: a phrase heard partly while speech
 * played, and a phrase whose words are a run of something we said recently. A short one
 * (under four words, e.g. "Running a command") only counts as echo within a few seconds of
 * playback, so "run the tests" in answer to "Should I run the tests?" still goes through.
 * Cues don't count; they are too short to be transcribed.
 */
import PhoneStt, { type Phrase } from "../../modules/phone-stt";
import { clog, send } from "../socket";
import { useStore } from "../store";
import { msSinceSpeech, playCue, recentlySaid } from "./player";

// ponytail: a guess; tune it on real clips the way stt_min_logprob was tuned on the server
export const MIN_CONFIDENCE = 0.4;

const subs: { remove(): void }[] = [];
let overReply = false; // some of the current phrase arrived while a reply was playing
let held: string[] = []; // finished phrases waiting for the pause
let flushTimer: ReturnType<typeof setTimeout> | null = null;

export function phoneSttAvailable(): boolean {
  return PhoneStt?.isAvailable() ?? false;
}

const words = (s: string) => s.toLowerCase().replace(/[^a-z0-9' ]+/g, " ").split(/\s+/).filter(Boolean);

const ECHO_TAIL_MS = 3000;

/** What was heard appears, word for word, in something we said: the speaker leaking in.
 *  `msQuiet`: how long the speaker has been silent. */
export function isEcho(heard: string, spoken: string[], msQuiet: number): boolean {
  const w = words(heard);
  if (w.length < 4 && msQuiet > ECHO_TAIL_MS) return false;
  const h = ` ${w.join(" ")} `;
  return h.length > 9 && spoken.some((s) => ` ${words(s).join(" ")} `.includes(h));
}

/** What to do with a finished phrase: hold it to send, drop it as garbled, or ignore it. */
export function judge(p: Phrase, overReply: boolean, spoken: string[], msQuiet: number): "send" | "garbled" | "ignore" {
  if (!p.isFinal || !p.text.trim() || overReply || isEcho(p.text, spoken, msQuiet)) return "ignore";
  return p.confidence >= 0 && p.confidence < MIN_CONFIDENCE ? "garbled" : "send";
}

/** Send what is held. Kept if the socket is down, to go with the next phrase. */
function flush(): void {
  flushTimer = null;
  const text = held.join(" ").trim();
  if (text && send({ type: "user_text", text })) {
    held = [];
    playCue("heard");
  }
}

function onPhrase(p: Phrase): void {
  overReply ||= msSinceSpeech() === 0;
  // Any result means you are still talking: push the send back.
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  if (p.isFinal) {
    const verdict = judge(p, overReply, recentlySaid, msSinceSpeech());
    overReply = false;
    clog(`phone stt final (${verdict}), confidence ${p.confidence.toFixed(2)}: ${p.text}`);
    if (verdict === "send") held.push(p.text.trim());
    else if (verdict === "garbled") {
      playCue("miss");
      useStore.getState().note(`didn't catch: "${p.text.trim()}"`);
    }
  }
  if (held.length) flushTimer = setTimeout(flush, useStore.getState().settings?.values.vad_silence_ms ?? 2000);
}

/** Start listening; returns an error message, or null when it is running. `onDead` runs
 *  if recognition fails later, so the mic can be shown as off instead of silently dead. */
export async function startPhoneStt(onDead: () => void): Promise<string | null> {
  if (!PhoneStt) return "this app build has no phone recognition; rebuild it";
  overReply = false;
  subs.push(
    PhoneStt.addListener("onPhrase", onPhrase),
    PhoneStt.addListener("onError", ({ message }) => {
      clog(`phone stt error: ${message}`);
      useStore.getState().note(`Phone recognition stopped (${message}). Tap the mic to start it again.`);
      onDead();
    }),
  );
  try {
    await PhoneStt.start();
    clog("phone stt on");
    return null;
  } catch (e) {
    await stopPhoneStt();
    return String(e);
  }
}

/** Stops the native side first, so the phrase it finalises on the way out is still heard.
 *  `send`: send what is held now (mic off); a restart keeps it for after (route change). */
export async function stopPhoneStt(send = true): Promise<void> {
  await PhoneStt?.stop();
  subs.splice(0).forEach((s) => s.remove());
  if (flushTimer) clearTimeout(flushTimer);
  flushTimer = null;
  if (send) flush();
  clog("phone stt off");
}

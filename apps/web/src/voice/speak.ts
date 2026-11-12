/**
 * The words on screen, as the narrator is given them to read.
 *
 * A step of a lesson is read as it is written: its title, then its words. The voice departs from the
 * text only where a sign would not come out right read as it stands, and then it says what a person
 * reading the step to a friend would say: "P&L" is "P and L", "-20" is "minus 20", "50bp" is "50 basis
 * points", "Ctrl+Z" is "Control Z". Everything else goes to the voice untouched, so what is heard is
 * what is read.
 *
 * Pure functions: Node imports this file too (scripts/voice.ts, through lines.ts).
 */

/** One sign and how it is said. Tried in order, each over the whole text. */
const SAID: [RegExp, string][] = [
  // Names with a sign in them.
  [/P&L/g, 'P and L'],
  // Keys: "Ctrl+Shift+Z" is "Control Shift Z".
  [/\bCtrl\+/g, 'Control '],
  [/\bShift\+/g, 'Shift '],
  [/\bAlt\+/g, 'Alt '],
  // A ticket's test, as its editor words it: "Position = 0%", "Open P&L > 50bp".
  [/ >= /g, ' is at least '],
  [/ <= /g, ' is at most '],
  [/ > /g, ' is above '],
  [/ < /g, ' is below '],
  [/ = /g, ' equals '],
  // A number below zero, and one written with its plus: "-20", "−100", "+50".
  [/(^|[\s“(])[-−](?=\d)/g, '$1minus '],
  [/(^|[\s“(])\+(?=\d)/g, '$1plus '],
  // Units written as signs or short forms.
  [/\b1 ?bp\b/g, '1 basis point'],
  [/(\d) ?bp\b/g, '$1 basis points'],
  [/\bbp\b/g, 'basis points'],
  [/(^|[^\d.,])1¢/g, '$11 cent'],
  [/(\d)¢/g, '$1 cents'],
  [/(\d)%/g, '$1 percent'],
  // A speed or a multiple: "1000×" is "1000 times". On its own it is the button that closes a panel.
  [/(\d)×/g, '$1 times'],
  [/\(× /g, '(times '],
  [/×/g, 'the cross'],
];

/** Text as the voice reads it: the same words, with the signs said. */
export function speak(text: string): string {
  let out = text;
  for (const [sign, said] of SAID) out = out.replace(sign, said);
  return out.replace(/\s+/g, ' ').trim();
}

/** A step read aloud: its title as a sentence of its own, then its words. */
export function spoken(step: { title: string; body: string }): string {
  const title = step.title.trim();
  const stop = /[.?!:]$/.test(title) ? '' : '.';
  return speak(`${title}${stop} ${step.body}`);
}

/** The words of a text, bare of case and punctuation: for telling how far a line strays from its text. */
export function bare(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

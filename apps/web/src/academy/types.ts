/**
 * The Academy's lesson model. A lesson is a lab on one of the campaign's markets:
 * one or two knobs build a ready-made bot, every change re-tests it on hidden
 * days, and the explanation deepens as you experiment: a first look, then the
 * mechanism once you have tried enough settings, then the technical layer once
 * you pass the understanding run (every goal at once, on the same hidden days).
 */
import type { Playbook } from '@tb/playbook';
import type { MetricId } from './metrics.ts';

export interface LessonParam {
  id: string;
  label: string;
  /** Shown after the value: "%", "¢", "×", "bp", "ticks", "shares". */
  unit: string;
  min: number;
  max: number;
  step: number;
  /** The setting the lab opens on. It must not pass the lesson by itself. */
  start: number;
  /** One line on what the knob does to the bot. */
  hint: string;
  /** Words for settings that are choices, not amounts, e.g. { [-1]: 'Fade', 1: 'Follow' }. */
  names?: Record<number, string>;
}

/** One layer of explanation. Paragraphs are plain text; formulas are written inline. */
export interface Tier {
  title: string;
  paragraphs: string[];
}

export interface Goal {
  metric: MetricId;
  op: '>=' | '<=';
  value: number;
  /** The goal in the player's words, e.g. "Worst day no worse than −$1,500". */
  label: string;
}

export interface Prediction {
  question: string;
  options: string[];
  /** Index into options. */
  answer: number;
  /** Shown after the first run, right or wrong. */
  why: string;
}

export interface Lesson {
  /** Stable id, e.g. "a01". Progress is saved under it. */
  id: string;
  /** Chapter number (CHAPTERS). */
  chapter: number;
  title: string;
  /** One sentence: the skill this lesson builds. */
  skill: string;
  /** The campaign level whose market, bot class and rivals the lab runs on. */
  levelId: string;
  params: LessonParam[];
  /** The bot under test for a setting of the knobs (same knobs, same bot). */
  bot(p: Record<string, number>): Playbook;
  /** Metrics shown in the lab, most important first; the first is the y axis of the experiment plot. */
  metrics: MetricId[];
  /** Optional: a prediction to commit to before the first run. */
  predict?: Prediction;
  /** [first look, after `explore` different settings, after passing]. */
  tiers: [Tier, Tier, Tier];
  /** Distinct settings to try before the second layer opens. */
  explore: number;
  /** The understanding run: all must hold at once on the hidden days. */
  goals: Goal[];
}

export interface Chapter {
  n: number;
  title: string;
  blurb: string;
}

/** Hidden days every lab is measured on: variants LAB_FIRST … LAB_FIRST + LAB_DAYS − 1. */
export const LAB_DAYS = 12;
export const LAB_FIRST = 301;

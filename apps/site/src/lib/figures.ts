// The benchmark figures on the home page, from dev/bench: [by hand, replay] for time, tokens and cost.
type Pair = [byHand: number, replay: number];
export type Values = [seconds: Pair, kiloTokens: Pair, dollars: Pair];

export const tasks: { name: string; values: Values }[] = [
  { name: 'Edit a YouTube description', values: [[56, 19], [539, 97], [0.21, 0.04]] },
  { name: 'Release a build to testers', values: [[26, 10], [530, 109], [0.1, 0.02]] },
  { name: 'Release with every setting', values: [[57, 28], [1290, 339], [0.29, 0.09]] },
  { name: 'The same, after a button was renamed', values: [[57, 38], [1290, 381], [0.29, 0.07]] },
];

export const show = [
  (v: number) => `${v} s`,
  (v: number) => (v >= 1000 ? `${(v / 1000).toFixed(2)}M` : `${v}k`),
  (v: number) => `$${v.toFixed(2)}`,
];

/** How long a bar is, in percent of the run by hand. */
export const width = (pair: Pair, k: number) => (100 * pair[k]) / pair[0];

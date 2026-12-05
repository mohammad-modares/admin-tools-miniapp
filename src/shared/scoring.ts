/**
 * Quiz speed scoring (spec §7).
 *
 * A correct answer is worth 100 points plus a speed bonus of up to 50
 * points, decaying linearly over the scoring window. A wrong answer is
 * worth 0, however fast it was.
 */

/** Answer time (ms) after which the speed bonus has fully decayed to 0. */
export const QUIZ_SCORING_WINDOW_MS = 30_000;

export const QUIZ_CORRECT_POINTS = 100;
export const QUIZ_MAX_SPEED_BONUS = 50;

export function quizPoints(correct: boolean, answerMs: number): number {
  if (!correct) return 0;
  const clamped = Math.max(0, Math.min(answerMs, QUIZ_SCORING_WINDOW_MS));
  const bonus = Math.round(
    QUIZ_MAX_SPEED_BONUS * (1 - clamped / QUIZ_SCORING_WINDOW_MS),
  );
  return QUIZ_CORRECT_POINTS + bonus;
}

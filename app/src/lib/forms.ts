import type { z } from 'zod';

/**
 * The first validation problem in words a person can act on, naming the line it's on
 * ("Line 3: Choose a unit for each amount.") for lists like recipe lines and menu parts.
 */
export function firstIssue(error: z.ZodError, fallback: string, lists: Record<string, string> = {}): string {
  const issue = error.issues[0];
  if (!issue) return fallback;
  const [list, index] = issue.path;
  if (typeof list === 'string' && typeof index === 'number' && lists[list]) return `${lists[list]} ${index + 1}: ${issue.message}`;
  return issue.message || fallback;
}

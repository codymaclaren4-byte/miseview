/** Whole days left until an ISO time, rounded DOWN like Stripe's checkout ("9 days free"); 0 on the last day or after. */
export function daysUntil(iso: string): number {
  return Math.max(0, Math.floor((new Date(iso).getTime() - Date.now()) / 86_400_000));
}

/** True while the time is still in the future. */
export function isFuture(iso: string): boolean {
  return new Date(iso).getTime() > Date.now();
}

/** The date a free trial started now would end (shown as the first charge date). */
export function trialEndFromNow(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

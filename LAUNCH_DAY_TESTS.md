# Launch-day test script

Run this in order once the app is hosted at app.miseview.com, **before** the website buttons are switched on
(LAUNCH_CHECKLIST step 12). Work through it with Claude: Claude watches the logs, the database and Stripe while you use
your phone. Write the result next to each step (✅ / ❌ + what happened). Stop at the first ❌ in parts A–C and fix it before going on.

Use **Stripe test mode** for parts A–E, then do part F once in live mode. Use a real email inbox you can open on your phone.
Allow about 2 hours.

## A. Getting in (phone, mobile data, not Wi-Fi)
1. Open app.miseview.com. It loads in under 3 seconds and looks right (dark theme, no broken layout).
2. Sign up with email. The confirmation email arrives within 2 minutes, **not in spam**, from MiseView.
3. Tap the link in the email **on the phone**. You land signed in, on onboarding.
4. Create the restaurant (name, time zone, week start). Lands on Billing (no access before the trial starts).
5. Log out. Log in again. Then "Forgot your password?": the reset email arrives and the link lets you choose a new one.
6. On a second device (laptop): sign up with Google using a different Google account. It works and asks for a restaurant.

## B. Trial and billing (Stripe test card 4242 4242 4242 4242)
7. Start the 14-day trial. Stripe Checkout shows $0 today, the charge date and $179/location/month.
8. Back in the app: Billing says "Trial" with the right end date; every tab opens.
9. "Manage billing" opens the Stripe customer portal; the card and plan are right.
10. Try starting a second trial with the same card on a new restaurant: refused (one trial per restaurant, person and card).
11. Stripe → Webhooks: every delivery shows 200.
12. Claude ends the test trial early in Stripe (test clock): access pauses, data is still there, the billing page explains why.
13. Test card that declines at renewal (4000 0000 0000 0341): access pauses with a clear message; nothing is deleted.
14. Cancel in the portal: access continues to the end of the paid period.

## C. The money numbers (the part customers trust us for)
15. Photograph a **real paper invoice** on the iPhone (not a screenshot). It's read within 5 minutes.
16. Check **every line** against the paper: item, pack size, quantity, unit price, line total, invoice total. Write down
    anything wrong. Lines the app isn't sure about must be flagged for review, never silently guessed.
17. Approve it. Match its items to ingredients. Prices show per base unit (per lb, per oz…).
18. Add one real recipe and one menu item with its real price. Work out the plate cost by hand on paper: it must match
    the app to the cent.
19. Import one real day of sales (POS export file). Food sales match the POS's own report for that day.
20. Weekly P&L for that week: food cost % = food purchases ÷ food sales (check on a calculator). A week with no invoices
    shows "—", never 0%.
21. Upload a PDF invoice and a long receipt photographed in two pictures. Both read correctly.

## D. Behind the scenes (Claude checks, you watch)
22. Netlify → Functions: `ai-queue-background` ran for the invoice; `queue-sweep` every 5 minutes; `pos-sync` hourly;
    `billing-sync` daily; `weekly-recap` hourly. No errors.
23. The Monday recap email arrives at 7 a.m. restaurant time (or Claude triggers one test send); the unsubscribe link works.
24. Anthropic console: today's spend matches the invoices read (about 3¢ per page); the monthly limit is set.
25. Supabase: daily backups on; Claude confirms a test restaurant can't see another restaurant's data (signed in as each).
26. The GitHub CI check on `main` is green.

## E. Team and edge cases
27. Invite a team member as Chef. The invite email arrives; they can see costs but not Billing or the P&L.
28. Invite an Employee: they see no costs or financials.
29. Add a second location: the P&L filter shows each location and both together.
30. Download all data (ZIP opens; spreadsheets have the invoice, recipe and sales data). Delete the test restaurant: it's gone.
31. Try uploading a 20 MB file and a Word document: both refused with a plain-language message.
32. Phone in airplane mode while uploading: a clear error, nothing half-saved.

## F. Live mode, once (real money)
33. Switch Stripe to live (Claude sets the live keys only after your go-ahead).
34. Start a trial with **your own real card** on a fresh restaurant. Then, in Stripe, end the trial so you're charged
    $179 once. The invoice email from Stripe arrives with the right business name and sales tax.
35. Refund it in Stripe. The refund shows on your card within a few days.
36. Delete the test restaurant and Stripe test data you don't need.

## Go / no-go
Launch (switch the website buttons on) only when every step in A–C and F is ✅, and anything ❌ in D–E has a fix or a
written workaround. Then: mark beta restaurants at /admin/beta before they check out, and watch the first real sign-up together.

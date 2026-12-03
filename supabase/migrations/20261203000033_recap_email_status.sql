-- A recap email is claimed as 'sending' and marked 'sent' once the mail service accepts it. A claim left at 'sending'
-- (the run was cut off mid-send) is released after 15 minutes so the person still gets the email.
alter table public.recap_emails add column status text not null default 'sent' check (status in ('sending', 'sent'));

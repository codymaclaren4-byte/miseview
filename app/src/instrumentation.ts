import type { Instrumentation } from 'next';

// Every server error (pages, server actions, route handlers) is recorded for the founder.
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { reportError } = await import('@/lib/errors/report');
  const digest = typeof err === 'object' && err !== null && 'digest' in err ? String((err as { digest: unknown }).digest) : undefined;
  await reportError(context.routeType === 'action' ? 'action' : context.routeType === 'route' ? 'api' : 'page', request.path, err, digest);
};

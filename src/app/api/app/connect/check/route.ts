import { withPhoneKey } from '@/lib/api/phone-auth'

/** A restricted gateway verifies each media/range request, even for a public post. */
export const GET = withPhoneKey(
  (_request, caller) =>
    new Response(null, {
      status: caller.authenticatedMedia ? 204 : 403,
      headers: { 'Cache-Control': 'private, no-store' },
    }),
)

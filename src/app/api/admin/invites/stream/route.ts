import { sql } from 'drizzle-orm'
import { withAdmin } from '@/lib/admin/guard'
import { onInviteChange } from '@/lib/admin/invite-events'
import { db } from '@/lib/db'

export const dynamic = 'force-dynamic'

/**
 * Wake a visible admin tab. The browser rechecks the current session to read
 * counts. No account, invitation, sign-in link or count travels on the stream.
 */
export const GET = withAdmin((request, actor) => {
  const encoder = new TextEncoder()
  let close = () => {}
  const stream = new ReadableStream<Uint8Array>(
    {
      start(controller) {
        let closed = false
        const write = (message: string) => {
          if (closed) return
          try {
            const active = db.get(sql`SELECT 1 FROM users u
            WHERE u.id = ${actor.userId} AND u.role = 'admin' AND u.approval = 'approved'
              AND NOT EXISTS (SELECT 1 FROM user_bans b WHERE b.user_id = u.id)`)
            if (!active || (controller.desiredSize ?? 0) <= 0) return close()
            controller.enqueue(encoder.encode(message))
          } catch {
            close()
          }
        }
        const unsubscribe = onInviteChange(() => write('event: refresh\ndata: {}\n\n'))
        const heartbeat = setInterval(() => write(': heartbeat\n\n'), 20_000)
        heartbeat.unref?.()
        close = () => {
          if (closed) return
          closed = true
          clearInterval(heartbeat)
          unsubscribe()
          request.signal.removeEventListener('abort', close)
          try {
            controller.close()
          } catch {
            // The reader may already have cancelled the stream.
          }
        }
        if (request.signal.aborted) return close()
        request.signal.addEventListener('abort', close, { once: true })
        write('retry: 5000\n\n')
      },
      cancel() {
        close()
      },
    },
    { highWaterMark: 8 },
  )
  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'X-Accel-Buffering': 'no',
      'Content-Encoding': 'identity',
    },
  })
})

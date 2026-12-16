import { readSmallBody } from '@/lib/auth/form-post'
import { NextResponse, type NextRequest } from 'next/server'
import { exchange } from '@/lib/auth/browser-connect'
import { appError } from '@/lib/api/phone-auth'
import { demoMode } from '@/lib/demo/mode'

/** Native callers prove possession. No browser session and no redirect. */
export async function POST(request: NextRequest) {
  const bad = () =>
    appError(400, 'connect_again', 'Start again from Connect this phone in the app.')
  if (
    demoMode() ||
    request.nextUrl.search ||
    ['origin', 'authorization', 'cookie', 'sec-fetch-site'].some((k) => request.headers.has(k))
  )
    return bad()
  const body = await readSmallBody(request, 'application/json', 1024)
  if (!body) return bad()
  let data: unknown
  try {
    data = JSON.parse(body)
  } catch {
    return bad()
  }
  const result = exchange(data, request.headers.get('x-adhx-entrance'))
  if (!result) return bad()
  if (result === 'full')
    return appError(409, 'too_many', 'Remove an old phone in Settings, then try again.')
  return NextResponse.json(result, {
    status: 201,
    headers: { 'Cache-Control': 'private, no-store' },
  })
}

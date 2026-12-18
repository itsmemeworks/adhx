import { ReceiveShare } from '@/components/next/ReceiveShare'

export const metadata = {
  title: 'Save to ADHX',
  referrer: 'no-referrer',
  robots: { index: false, follow: false },
}

export default function ReceivePage() {
  return <ReceiveShare />
}

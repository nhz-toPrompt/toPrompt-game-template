import { notFound } from 'next/navigation';
import { HarnessHost } from '@/components/game/HarnessHost';

/** Dev-only foundation harnesses (camera conformance, stress). 404 in production builds. LOCKED. */
const HARNESSES = ['camera', 'stress'];

export default async function DevHarnessPage({ params }: { params: Promise<{ name: string }> }) {
  const { name } = await params;
  if (process.env.NODE_ENV === 'production' || !HARNESSES.includes(name)) notFound();
  return <HarnessHost name={name} />;
}

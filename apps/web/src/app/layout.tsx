import type { Metadata } from 'next';
import { Suspense } from 'react';
import { JetBrains_Mono, Orbitron, Space_Grotesk } from 'next/font/google';
import { Providers } from './providers';
import { Background } from '@/components/bg/Background';
import { SimBanner } from '@/components/shell/SimBanner';
import { TopNav } from '@/components/shell/TopNav';
import './globals.css';

const grotesk = Space_Grotesk({ subsets: ['latin'], weight: ['400', '500', '600', '700'], variable: '--font-space-grotesk' });
const mono = JetBrains_Mono({ subsets: ['latin'], weight: ['400', '500', '700'], variable: '--font-jetbrains-mono' });
const orbitron = Orbitron({ subsets: ['latin'], weight: ['700', '900'], variable: '--font-orbitron' });

export const metadata: Metadata = {
  title: 'PolyStrip · Simulation',
  description: 'Pendle for Polymarket, policed by AI agents — Polygon fork simulation.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${grotesk.variable} ${mono.variable} ${orbitron.variable}`}>
      <body>
        <Suspense fallback={null}>
          <Background />
        </Suspense>
        {/* Calm surface behind the content column so text never sits on busy glyphs */}
        <div
          aria-hidden
          className="pointer-events-none fixed inset-0 -z-[5]"
          style={{ background: 'radial-gradient(ellipse 760px 70% at 50% 45%, rgba(5,7,13,0.94) 0%, rgba(5,7,13,0.86) 55%, rgba(5,7,13,0.55) 100%)' }}
        />
        <Providers>
          <div className="flex min-h-screen flex-col">
            <SimBanner />
            <TopNav />
            <main className="mx-auto w-full max-w-[1400px] flex-1 px-6 pb-10 pt-5">{children}</main>
          </div>
        </Providers>
      </body>
    </html>
  );
}

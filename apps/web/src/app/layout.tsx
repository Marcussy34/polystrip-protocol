import type { Metadata } from 'next';
import { IBM_Plex_Mono, IBM_Plex_Sans, Spectral } from 'next/font/google';
import { Providers } from './providers';
import { SimBanner } from '@/components/shell/SimBanner';
import { TopNav } from '@/components/shell/TopNav';
import './globals.css';

const plexSans = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-plex-sans' });
const plexMono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-plex-mono' });
const spectral = Spectral({ subsets: ['latin'], weight: ['400'], variable: '--font-spectral' });

export const metadata: Metadata = {
  title: 'PolyStrip · Simulation',
  description: 'Pendle for Polymarket, policed by AI agents — Polygon fork simulation.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${plexSans.variable} ${plexMono.variable} ${spectral.variable}`}>
      <body>
        <Providers>
          <div className="flex min-h-screen flex-col">
            <SimBanner />
            <TopNav />
            <main className="mx-auto w-full max-w-[1320px] flex-1 px-8 pb-14 pt-8">{children}</main>
          </div>
        </Providers>
      </body>
    </html>
  );
}

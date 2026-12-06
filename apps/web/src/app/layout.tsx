import type { Metadata } from 'next';
import { IBM_Plex_Mono, IBM_Plex_Sans, Spectral } from 'next/font/google';
import { Providers } from './providers';
import { SimBanner } from '@/components/shell/SimBanner';
import { TopNav } from '@/components/shell/TopNav';
import { ContractsFooter } from '@/components/shell/ContractsFooter';
import { IS_MAINNET } from '@/lib/chain';
import './globals.css';

const plexSans = IBM_Plex_Sans({ subsets: ['latin'], weight: ['400', '500', '600'], variable: '--font-plex-sans' });
const plexMono = IBM_Plex_Mono({ subsets: ['latin'], weight: ['400', '500'], variable: '--font-plex-mono' });
const spectral = Spectral({ subsets: ['latin'], weight: ['400'], variable: '--font-spectral' });

export const metadata: Metadata = IS_MAINNET
  ? { title: 'PolyStrip · Polygon Mainnet', description: 'Pendle for Polymarket, policed by AI agents — live on Polygon Mainnet (137).' }
  : { title: 'PolyStrip · Polygon Mainnet fork', description: 'Pendle for Polymarket, policed by AI agents — on a Polygon Mainnet fork with the real Polymarket V1 contracts.' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${plexSans.variable} ${plexMono.variable} ${spectral.variable}`}>
      <body>
        <Providers>
          <div className="flex min-h-screen flex-col">
            <SimBanner />
            <TopNav />
            <main className="mx-auto w-full max-w-[1320px] flex-1 px-8 pb-14 pt-8">{children}</main>
            <ContractsFooter />
          </div>
        </Providers>
      </body>
    </html>
  );
}

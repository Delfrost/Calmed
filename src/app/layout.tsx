import type { Metadata } from 'next';
import { SessionProvider } from 'next-auth/react';
import './globals.css';
import ConnectionStatus from '@/components/shared/ConnectionStatus';

// ============================================================================
// Font Configuration
// ============================================================================

// ============================================================================
// Metadata
// ============================================================================

export const metadata: Metadata = {
  title: 'CalMed — Clinic Management',
  description:
    'Premium clinic management platform for polyclinics and pharmacies. Manage appointments, prescriptions, inventory, billing, and analytics — all in one place.',
  keywords: [
    'clinic management',
    'healthcare SaaS',
    'prescription management',
    'pharmacy inventory',
    'medical billing',
    'patient records',
  ],
};

// ============================================================================
// Root Layout
// ============================================================================

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className="h-full antialiased"
    >
      <body className="min-h-full flex flex-col bg-bg text-slate-800 font-sans">
        <SessionProvider>
          <ConnectionStatus />
          {children}
        </SessionProvider>
      </body>
    </html>
  );
}

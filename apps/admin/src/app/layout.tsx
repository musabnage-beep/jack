import '@jack/tokens/css';
import './globals.css';

import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

/**
 * The dashboard is used by store administrators in Saudi Arabia, so the document
 * is Arabic and right-to-left by default. Latin numerals and SKUs still read
 * correctly inside an RTL document; the browser's bidi algorithm handles them.
 */
export const metadata: Metadata = {
  title: 'لوحة الإدارة | جاك ماركت',
  description: 'إدارة المستخدمين والفروع والمنتجات والإعدادات في جاك ماركت',
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#6D28D9',
};

export default function RootLayout({ children }: { children: ReactNode }): ReactNode {
  return (
    <html lang="ar" dir="rtl">
      <body className="min-h-screen font-arabic">{children}</body>
    </html>
  );
}

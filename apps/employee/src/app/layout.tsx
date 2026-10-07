import '@jack/tokens/css';
import './globals.css';

import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';

/**
 * The dashboard is used by branch staff in Saudi Arabia, so the document is
 * Arabic and right-to-left by default. Latin numerals and SKUs still read
 * correctly inside an RTL document; the browser's bidi algorithm handles them.
 */
export const metadata: Metadata = {
  title: 'لوحة الموظف | جاك ماركت',
  description: 'إدارة الطلبات والمخزون لفرع جاك ماركت',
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

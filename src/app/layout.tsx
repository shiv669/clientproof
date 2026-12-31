import './globals.css';
import './product.css';
import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'ClientProof | Clear approvals for creative work', description: 'Version specific client approvals for freelance video teams.' };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="en"><body>{children}</body></html>;
}

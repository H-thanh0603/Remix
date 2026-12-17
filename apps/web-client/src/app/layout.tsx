import type { Metadata } from 'next';
import './globals.css';
import { Navbar } from '@/components/Navbar';

export const metadata: Metadata = {
  title: 'VerseLoom — The TikTok of Playable Worlds',
  description:
    'Tạo, chơi ngay trên trình duyệt trong 3 giây và Remix thế giới tương tác bằng ngôn ngữ tự nhiên.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="vi">
      <body>
        <Navbar />
        {children}
      </body>
    </html>
  );
}

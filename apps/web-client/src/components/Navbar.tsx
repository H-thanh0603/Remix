'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

export function Navbar() {
  const pathname = usePathname();

  return (
    <header className="topbar">
      <Link href="/" className="brand">
        <span className="brand-dot" />
        <span>VerseLoom</span>
        <span className="badge" style={{ marginLeft: 4 }}>
          Playable Worlds
        </span>
      </Link>

      <nav className="nav-links" aria-label="Điều hướng chính">
        <Link
          href="/"
          className="nav-link"
          aria-current={pathname === '/' ? 'page' : undefined}
        >
          Feed Khám Phá
        </Link>
        <Link
          href="/create"
          className="nav-link"
          aria-current={pathname === '/create' ? 'page' : undefined}
        >
          + Tạo Thế Giới (30s)
        </Link>
        <Link
          href="/economics"
          className="nav-link"
          aria-current={pathname === '/economics' ? 'page' : undefined}
        >
          Unit Economics &amp; CAS
        </Link>
        <Link href="/play/w_dalat_cafe_1990" className="btn btn-primary btn-sm">
          Chơi Ngay: Đà Lạt 1990
        </Link>
      </nav>
    </header>
  );
}

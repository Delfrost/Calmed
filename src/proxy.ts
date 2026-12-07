import { auth } from '@/lib/auth';
import { NextResponse } from 'next/server';
import { pageForRole } from '@/lib/access-policy';
import { homeopathyStaffRole } from '@/lib/homeopathy-demo';

export default auth((req) => {
  const pathname = req.nextUrl.pathname;
  const section = pathname.split('/')[1];
  if (homeopathyStaffRole(req.auth?.user)) {
    return NextResponse.redirect(new URL(`/homeopathy${pathname === '/doctor/homeopathy' ? req.nextUrl.search : ''}`, req.url));
  }
  if (['admin', 'doctor', 'receptionist', 'pharmacist', 'nurse'].includes(section)) {
    if (!req.auth?.user) return NextResponse.redirect(new URL('/login', req.url));
    const home = pageForRole(req.auth.user.role);
    if (!home) return NextResponse.redirect(new URL('/login', req.url));
    if (home !== `/${section}`) return NextResponse.redirect(new URL(home, req.url));
  }
  if (pathname === '/login' && req.auth?.user) {
    return NextResponse.redirect(new URL(pageForRole(req.auth.user.role) || '/', req.url));
  }
  return NextResponse.next();
});

export const config = { matcher: ['/admin/:path*', '/doctor/:path*', '/receptionist/:path*', '/pharmacist/:path*', '/nurse/:path*', '/login'] };

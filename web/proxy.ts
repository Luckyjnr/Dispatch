import { signInPath } from '../shared/sign-in-return';
import { NextResponse, type NextRequest } from 'next/server';

export function proxy(request: NextRequest) {
  if (!request.cookies.get('dispatch_session')?.value)
    return NextResponse.redirect(
      new URL(
        signInPath(request.nextUrl.pathname + request.nextUrl.search),
        request.url,
      ),
    );
  return NextResponse.next();
}
export const config = {
  matcher: [
    '/dashboard/:path*',
    '/inbox/:path*',
    '/settings/:path*',
    '/refunds/:path*',
    '/agent-runs/:path*',
    '/tests/:path*',
  ],
};

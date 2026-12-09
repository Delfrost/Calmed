import NextAuth from 'next-auth';
import Credentials from 'next-auth/providers/credentials';
import { compare } from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { consumeLimit } from '@/lib/rate-limit';
import { assertProductionSecret } from '@/lib/auth-secret';
import { demoClinic, homeopathyEnabled } from '@/lib/homeopathy-demo';

// ---------------------------------------------------------------------------
// Module augmentation — extend NextAuth types with our custom fields
// ---------------------------------------------------------------------------

declare module 'next-auth' {
  interface User {
    role?: string;
    clinicId?: string;
    firstName?: string;
    lastName?: string;
    doctorProfileId?: string | null;
  }
  interface Session {
    user: User & {
      id: string;
      role: string;
      clinicId: string;
      firstName: string;
      lastName: string;
      doctorProfileId: string | null;
    };
  }
}

declare module '@auth/core/jwt' {
  interface JWT {
    role?: string;
    clinicId?: string;
    firstName?: string;
    lastName?: string;
    doctorProfileId?: string | null;
  }
}

// ---------------------------------------------------------------------------
// NextAuth configuration
// ---------------------------------------------------------------------------

const authSecret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
if (process.env.NODE_ENV === 'production') assertProductionSecret(authSecret);

export const { handlers, auth, signIn, signOut } = NextAuth({
  secret: authSecret,
  providers: [
    Credentials({
      name: 'credentials',
      credentials: {
        email: { label: 'Email', type: 'email' },
        password: { label: 'Password', type: 'password' },
      },
      async authorize(credentials) {
        if (typeof credentials?.email !== 'string' || typeof credentials?.password !== 'string' || credentials.email.length > 200 || Buffer.byteLength(credentials.password, 'utf8') > 72) return null;
        if (process.env.NODE_ENV === 'production' && !homeopathyEnabled() && ['doctor123', 'nurse123', 'reception123', 'pharma123', 'admin123'].includes(credentials.password)) return null;
        const email = credentials.email.trim().toLowerCase();
        await consumeLimit(`staff-login:${email}`, 10, 15 * 60 * 1000);

        const user = await prisma.user.findUnique({
          where: { email },
          include: { doctorProfile: true },
        });

        if (!user || !user.isActive || (user.clinicId === demoClinic && !homeopathyEnabled())) return null;

        const isValid = await compare(
          credentials.password as string,
          user.passwordHash,
        );
        if (!isValid) return null;

        return {
          id: user.id,
          email: user.email,
          name: `${user.firstName} ${user.lastName}`,
          role: user.role,
          clinicId: user.clinicId,
          firstName: user.firstName,
          lastName: user.lastName,
          doctorProfileId: user.doctorProfile?.id || null,
        };
      },
    }),
  ],
  pages: {
    signIn: '/login',
  },
  session: {
    strategy: 'jwt',
    maxAge: 8 * 60 * 60, // One working shift
  },
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.role = user.role;
        token.clinicId = user.clinicId;
        token.firstName = user.firstName;
        token.lastName = user.lastName;
        token.doctorProfileId = user.doctorProfileId;
      } else if (token.sub) {
        const current = await prisma.user.findUnique({ where: { id: token.sub }, select: { isActive: true, role: true, clinicId: true } });
        if (!current?.isActive || current.role !== token.role || current.clinicId !== token.clinicId ||
          (current.clinicId === demoClinic && !homeopathyEnabled())) return null;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.sub!;
        session.user.role = token.role as string;
        session.user.clinicId = token.clinicId as string;
        session.user.firstName = token.firstName as string;
        session.user.lastName = token.lastName as string;
        session.user.doctorProfileId =
          (token.doctorProfileId as string | null) ?? null;
      }
      return session;
    },
  },
});

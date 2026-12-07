import type { NextAuthOptions } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import GoogleProvider from "next-auth/providers/google";
import AppleProvider from "next-auth/providers/apple";
import type { Provider } from "next-auth/providers/index";
import { PrismaAdapter } from "@next-auth/prisma-adapter";
import { Role } from "@prisma/client";
import { prisma } from "./lib/prisma";
import { clientIpFromHeaders } from "./lib/rate-limit";
import { rateLimitByKey } from "./lib/rate-limit-db";
import argon2 from "argon2";
import { getServerSession } from "next-auth";

// Social sign-in (Fix List 0.4). A provider is only registered when its keys are set, so a missing key never breaks
// email login. Google and Apple both verify the address they return, so an existing email account is linked rather than
// refused with OAuthAccountNotLinked.
function socialProviders(): Provider[] {
  const list: Provider[] = [];
  if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
    list.push(
      GoogleProvider({
        clientId: process.env.GOOGLE_CLIENT_ID,
        clientSecret: process.env.GOOGLE_CLIENT_SECRET,
        allowDangerousEmailAccountLinking: true,
      }),
    );
  }
  if (process.env.APPLE_ID && process.env.APPLE_SECRET) {
    list.push(
      AppleProvider({
        clientId: process.env.APPLE_ID,
        clientSecret: process.env.APPLE_SECRET,
        allowDangerousEmailAccountLinking: true,
      }),
    );
  }
  return list;
}

export const authOptions: NextAuthOptions = {
  adapter: PrismaAdapter(prisma),
  secret: process.env.NEXTAUTH_SECRET,
  session: { strategy: "jwt" },

  providers: [
    Credentials({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },

      async authorize(credentials, req) {
        const email = credentials?.email?.toString().toLowerCase().trim();
        const password = credentials?.password?.toString();
        const ip = clientIpFromHeaders(req?.headers);
        const limit = await rateLimitByKey(
          "auth:login",
          `${ip}:${email ?? "unknown"}`,
          10,
          10 * 60 * 1000,
        );

        if (!limit.ok || !email || !password) {
          return null;
        }

        const user = await prisma.user.findUnique({
          where: { email },
        });

        if (!user?.passwordHash || user.blockedAt) {
          return null;
        }

        const passwordIsValid = await argon2.verify(
          user.passwordHash,
          password,
        );

        if (!passwordIsValid) {
          return null;
        }

        return {
          id: user.id,
          email: user.email,
          role: user.role,
        };
      },
    }),
    ...socialProviders(),
  ],

  callbacks: {
    // A blocked account must not get in through Google/Apple either; an unverified Google email is refused.
    async signIn({ user, account, profile }) {
      if (!account || account.provider === "credentials") return true;
      if (account.provider === "google" && (profile as { email_verified?: boolean } | undefined)?.email_verified === false) {
        return false;
      }
      if (!user?.email) return false;
      const existing = await prisma.user.findUnique({ where: { email: user.email.toLowerCase() }, select: { blockedAt: true } });
      return !existing?.blockedAt;
    },

    async jwt({ token, user }) {
      if (user) {
        token.id = user.id;
        token.role = user.role ?? Role.USER;
      }

      return token;
    },

    async session({ session, token }) {
      if (session.user) {
        session.user.id = token.id ?? token.sub ?? "";
        session.user.role = token.role ?? Role.USER;
      }

      return session;
    },
  },

  pages: {
    signIn: "/login",
  },
};

export async function auth() {
  return getServerSession(authOptions);
}

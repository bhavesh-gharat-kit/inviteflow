// lib/prisma.ts
//
// Single PrismaClient instance. In dev, Next.js hot-reload re-evaluates modules
// on every change, so the client is cached on globalThis to avoid exhausting
// the MySQL connection pool with a new client per reload.

import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
}

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prisma

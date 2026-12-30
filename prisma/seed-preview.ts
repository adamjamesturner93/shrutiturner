import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PrismaPg } from "@prisma/adapter-pg";
import { AcceptanceType, PrismaClient, UserRole } from "@prisma/client";

function readEnvValue(key: "DIRECT_URL" | "DATABASE_URL"): string | undefined {
  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) return undefined;

  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const idx = trimmed.indexOf("=");
    if (idx < 0) continue;
    if (trimmed.slice(0, idx).trim() !== key) continue;
    return trimmed
      .slice(idx + 1)
      .trim()
      .replace(/^['"]|['"]$/g, "");
  }

  return undefined;
}

const connectionString =
  readEnvValue("DATABASE_URL") ||
  readEnvValue("DIRECT_URL") ||
  process.env.DATABASE_URL ||
  process.env.DIRECT_URL;

if (!connectionString) {
  throw new Error("Missing DATABASE_URL or DIRECT_URL for preview seed script.");
}

if (process.env.VERCEL_ENV === "production" && process.env.ALLOW_PREVIEW_FIXTURES !== "1") {
  throw new Error("Preview fixtures are blocked in production unless ALLOW_PREVIEW_FIXTURES=1.");
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString }),
});

const namespace = (process.env.PREVIEW_FIXTURE_NAMESPACE || "preview").trim().toLowerCase();

function fixtureEmail(label: string) {
  return `${namespace}.${label}@shrutiturner.preview.invalid`;
}

async function main() {
  const owner = await prisma.user.upsert({
    where: { email: fixtureEmail("owner") },
    update: {
      role: UserRole.owner_admin,
      firstName: "Preview",
      lastName: "Owner",
      name: "Preview Owner",
      emailVerified: new Date(),
    },
    create: {
      email: fixtureEmail("owner"),
      role: UserRole.owner_admin,
      firstName: "Preview",
      lastName: "Owner",
      name: "Preview Owner",
      emailVerified: new Date(),
    },
  });

  const instructor = await prisma.user.upsert({
    where: { email: fixtureEmail("instructor") },
    update: {
      role: UserRole.admin,
      firstName: "Preview",
      lastName: "Instructor",
      name: "Preview Instructor",
      instructorProfileEntryId: "preview-instructor-profile",
      emailVerified: new Date(),
    },
    create: {
      email: fixtureEmail("instructor"),
      role: UserRole.admin,
      firstName: "Preview",
      lastName: "Instructor",
      name: "Preview Instructor",
      instructorProfileEntryId: "preview-instructor-profile",
      emailVerified: new Date(),
    },
  });

  const member = await prisma.user.upsert({
    where: { email: fixtureEmail("member") },
    update: {
      role: UserRole.member,
      firstName: "Preview",
      lastName: "Member",
      name: "Preview Member",
      emailVerified: new Date(),
      hasAgreedToTerms: true,
      hasAgreedToHealth: true,
    },
    create: {
      email: fixtureEmail("member"),
      role: UserRole.member,
      firstName: "Preview",
      lastName: "Member",
      name: "Preview Member",
      emailVerified: new Date(),
      hasAgreedToTerms: true,
      hasAgreedToHealth: true,
    },
  });

  for (const type of [
    AcceptanceType.terms,
    AcceptanceType.health_waiver,
    AcceptanceType.health_data,
  ]) {
    await prisma.acceptanceEvent.upsert({
      where: {
        id: `${namespace}_${member.id}_${type}`,
      },
      update: {
        acceptedAt: new Date(),
      },
      create: {
        id: `${namespace}_${member.id}_${type}`,
        userId: member.id,
        actorUserId: member.id,
        type,
        version: "preview-fixture-v1",
        acceptanceSurface: "preview_seed",
        acceptedAt: new Date(),
      },
    });
  }

  console.log("Preview fixtures seeded.");
  console.log(`Owner: ${owner.email}`);
  console.log(`Member: ${member.email}`);
  console.log(`Instructor: ${instructor.email}`);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

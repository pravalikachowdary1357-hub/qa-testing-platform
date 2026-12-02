// Sets a new password for ONE user (default: the System Administrator).
// Changes only the passwordHash column of the matching user. Nothing else.
//
// Usage (PowerShell, from the backend folder):
//   $env:DATABASE_URL    = "postgresql://..."      (the database to change)
//   $env:RESET_PASSWORD  = "the-new-password"      (at least 8 characters)
//   node prisma/reset-user-password.cjs
//
// Optional:
//   $env:RESET_EMAIL = "tester@testsphere.local"   (default: admin@testsphere.local)
//   $env:RESET_EMAIL = "ALL_DEMO"                  (every *@testsphere.local user)
const path = require('path');

const bcrypt = require(path.join(__dirname, '..', 'node_modules', 'bcryptjs'));
const { PrismaClient } = require(
  path.join(__dirname, '..', 'dist', 'generated', 'prisma', 'client.js'),
);
const { PrismaPg } = require(
  path.join(__dirname, '..', 'node_modules', '@prisma', 'adapter-pg'),
);

require('dotenv').config({ path: path.join(__dirname, '..', '.env') });

const newPassword = process.env.RESET_PASSWORD;
const targetEmail = (process.env.RESET_EMAIL || 'admin@testsphere.local').trim().toLowerCase();

if (!process.env.DATABASE_URL) {
  console.error('DATABASE_URL is not set. Set it first, then run this again.');
  process.exit(1);
}
if (!newPassword || newPassword.length < 8) {
  console.error('RESET_PASSWORD must be set and at least 8 characters long.');
  process.exit(1);
}

const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});

async function main() {
  const host = new URL(process.env.DATABASE_URL).hostname;
  console.log(`Database host: ${host}`);

  const where =
    targetEmail === 'all_demo'
      ? { email: { endsWith: '@testsphere.local' } }
      : { email: targetEmail };

  const users = await prisma.user.findMany({ where, select: { id: true, email: true } });
  if (users.length === 0) {
    console.error(`No user found for ${targetEmail}. Nothing was changed.`);
    process.exitCode = 1;
    return;
  }

  const passwordHash = await bcrypt.hash(newPassword, 10);
  for (const user of users) {
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash } });
    console.log(`Password updated for ${user.email}`);
  }
}

main()
  .catch((error) => {
    console.error('Reset failed:', error.message);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

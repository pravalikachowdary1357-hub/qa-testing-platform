// LOCAL ONLY. Sets the password of every @testsphere.local account in the throw-away
// verify database to the demo password shown on the login page ("ChangeMe123!").
// Refuses to run unless the database is on this computer AND named testsphere_verify.
// Only the passwordHash column is changed.
const path = require('path');
const bcrypt = require(path.join(__dirname, '..', 'node_modules', 'bcryptjs'));
const { PrismaClient } = require(path.join(__dirname, '..', 'dist', 'generated', 'prisma', 'client.js'));
const { PrismaPg } = require(path.join(__dirname, '..', 'node_modules', '@prisma', 'adapter-pg'));

const url = process.env.DATABASE_URL || '';
if (!/@(localhost|127\.0\.0\.1)[:/]/.test(url) || !/\/testsphere_verify/.test(url)) {
  console.error('Stopping: this only runs on the local testsphere_verify database.');
  process.exit(1);
}

const PASSWORD = 'ChangeMe123!';
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

(async () => {
  const hash = await bcrypt.hash(PASSWORD, 10);
  const r = await prisma.user.updateMany({
    where: { email: { endsWith: '@testsphere.local' } },
    data: { passwordHash: hash },
  });
  console.log(`Updated ${r.count} local demo accounts. Password is now: ${PASSWORD}`);
})()
  .catch((e) => { console.error('Failed:', e); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());

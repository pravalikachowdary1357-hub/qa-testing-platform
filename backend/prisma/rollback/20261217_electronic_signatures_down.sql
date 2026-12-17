-- Undo of 20261217180000_add_electronic_signatures. Only run after setting
-- ESIGN_ENABLED off. Turning the switch off is enough to stop signing; this
-- removes the table AND every saved signature, so back up first.
DROP TABLE IF EXISTS "electronic_signatures";
DELETE FROM "_prisma_migrations" WHERE migration_name = '20261217180000_add_electronic_signatures';

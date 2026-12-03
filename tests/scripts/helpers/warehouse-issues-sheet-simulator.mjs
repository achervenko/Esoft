import { sourceDocument } from "./issue-sheets.fixture.mjs";
import { startSimulator } from "./issue-sheets-simulator.mjs";
import { verifySync } from "./issue-sheets-sync.integration.mjs";
import {
  verifyManualMatches,
  verifyRevisionWarnings,
} from "./issue-sheets-manual-matches.integration.mjs";
import {
  importKit,
  verifyKitConflict,
  verifyPagination,
  verifyQuietSourceChanges,
} from "./issue-sheets-import.integration.mjs";
import { restoreFullKit, verifyKit } from "./issue-sheets-kits.integration.mjs";
import {
  verifyFullKit,
  verifyPartialKit,
} from "./issue-sheets-operations.integration.mjs";

export async function importFromSimulator(c, sourceCode, document) {
  const row = sourceDocument(document);
  const simulator = await startSimulator(row);
  try {
    const sync = await verifySync(c, sourceCode, document, row, simulator);
    await verifyPagination(c, row, sync.other, sync, simulator);
    const imported = await importKit(c, sourceCode, row, sync, simulator);
    const kit = await verifyKit(c, sync, simulator, imported);
    await verifyKitConflict(c, sync, simulator, imported, kit);
    await verifyPartialKit(c, kit);
    const full = await restoreFullKit(
      c,
      sourceCode,
      sync,
      simulator,
      imported,
      kit,
    );
    await verifyFullKit(c, full);
    await verifyQuietSourceChanges(c, row, sync, simulator);
    await verifyManualMatches(c, sourceCode, row, sync, simulator);
    await verifyRevisionWarnings(c, sourceCode, row, sync, simulator);
    return { id: sync.sheetId };
  } finally {
    await simulator.close();
  }
}

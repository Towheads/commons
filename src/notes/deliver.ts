import { parseNote } from "./note.ts";
import { sendNote } from "./send.ts";
import { httpsTransport, type Transport } from "./transport.ts";

/**
 * What the detached process runs: `<clone> <note as JSON>`. A note that is not exactly a note is
 * dropped, and one the member's choice no longer allows is not sent. Never throws.
 */
export async function deliverMain(args: string[], transport: Transport): Promise<void> {
  try {
    const [clone, json] = args;
    if (clone === undefined || json === undefined || args.length !== 2) return;
    const note = parseNote(JSON.parse(json));
    if (note !== null) await sendNote(clone, note, transport);
  } catch {
    // Nothing to report to: the sync that started this has already finished.
  }
}

if (process.argv[1] === import.meta.filename) {
  await deliverMain(process.argv.slice(2), httpsTransport);
}

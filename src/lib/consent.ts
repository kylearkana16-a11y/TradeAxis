/**
 * P2K.5: what a user agrees to, one document each, never bundled. The legal texts are drafts that no lawyer has reviewed, so TradeAxis shows
 * short plain summaries marked as drafts and publishes no policy. `approved` stays false until the owner has an approved text;
 * `src/server/env.ts` refuses public registration on a real address before that. A changed text gets a new `version` and is asked again.
 */
export const CONSENTS = {
  terms: { version: "draft-2026-12-26", approved: false, required: true, title: "Terms of Service", label: "I accept the Terms of Service.", summary: "TradeAxis is a journal and analytics tool in public testing. It gives no trading or tax advice and never places a trade." },
  privacy: { version: "draft-2026-12-26", approved: false, required: true, title: "Privacy Policy", label: "I have read the Privacy Policy.", summary: "Your email address, your profile and the records you add are used to run your workspace. They are not sold." },
  processing: { version: "draft-2026-12-26", approved: false, required: true, title: "Data processing", label: "I agree that TradeAxis stores and processes these records for me.", summary: "Records and files are stored with Supabase. Only you can open your workspace. You can export your data or delete your account in Settings." },
  mt5_sync: { version: "draft-2026-12-26", approved: false, required: false, title: "Read-only MT5 synchronization", label: "I agree that TradeAxis Connector reads the MT5 accounts I connect and sends their data to my workspace.", summary: "It reads the balance, equity, open positions, orders and deal history. It never trades and never asks for a password. You can disconnect at any time." },
  screenshots: { version: "capture-2026-12-25", approved: false, required: false, title: "Automatic screenshots", label: "Asked for each MT5 account before screenshots are switched on.", summary: "Off until you switch it on for an account whose broker permits it." },
  marketing: { version: "draft-2026-12-26", approved: false, required: false, title: "News by email", label: "Send me product news by email. Optional.", summary: "Off unless you choose it. No news is sent during public testing." },
} as const;

export type ConsentDocument = keyof typeof CONSENTS;
export const CONSENT_DOCUMENTS = Object.keys(CONSENTS) as ConsentDocument[];
export const REQUIRED_CONSENTS = CONSENT_DOCUMENTS.filter((d) => CONSENTS[d].required);
/** Texts that must be approved before anyone outside a test can register. */
export const LAUNCH_CONSENTS: ConsentDocument[] = [...REQUIRED_CONSENTS, "mt5_sync", "screenshots"];

export interface ConsentRecord { document: ConsentDocument; version: string; granted: boolean; recordedAt: string }

/** The newest answer to the current version of a document. An answer to an older version does not count. */
export const isGranted = (records: readonly ConsentRecord[], document: ConsentDocument) =>
  records.find((r) => r.document === document && r.version === CONSENTS[document].version)?.granted === true;

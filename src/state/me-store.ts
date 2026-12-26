import type { ConsentDocument, ConsentRecord } from "@/lib/consent";
import { isGranted } from "@/lib/consent";
import type { GuideMark, Me } from "@/lib/onboarding";
import { setGuideAction } from "@/server/actions/account";
import { createStore } from "./create-store";
import { callServer } from "./saved-records";

/** P2K.5: the signed-in user's own details, consents and guide. `ready` stays false in the demo. */
const store = createStore<Me & { ready: boolean }>({
  ready: false, firstName: "", lastName: "", username: "", onboarding: "done", guideHidden: true, guideDone: [], consents: [], publicAccount: false,
});
export const useMe = store.use;
export const hydrateMe = (me: Me) => store.set({ ...me, ready: true });
export const putMe = (patch: Partial<Me>) => store.set(patch);
export const putConsents = (consents: ConsentRecord[]) => store.set({ consents });
/** A public account that has not agreed to this yet. A personal installation is never asked. */
export const asksFor = (me: Me, document: ConsentDocument) => me.publicAccount && !isGranted(me.consents, document);

/** Remembers a step that leaves no record of its own. Failing to is harmless: the step just stays open. */
export function markGuide(done: GuideMark) {
  const { ready, guideDone } = store.get();
  if (!ready || guideDone.includes(done)) return;
  store.set({ guideDone: [...guideDone, done] });
  void callServer(() => setGuideAction({ done }));
}

export async function showGuide(shown: boolean) {
  // Shown at once; a refused save puts it back.
  store.set({ guideHidden: !shown });
  const result = await callServer(() => setGuideAction({ hidden: !shown }));
  if (!result.ok) store.set({ guideHidden: shown });
  return result;
}

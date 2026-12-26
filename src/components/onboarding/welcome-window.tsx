"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { ModalDialog } from "@/components/ui/dialog";
import { Field, formText, TextField } from "@/components/ui/field";
import { NativeSelect, toOptions } from "@/components/ui/native-select";
import { SUPPORTED_CURRENCIES } from "@/lib/finance/currency";
import { HEARD_FROM, NAME_MAX } from "@/lib/onboarding";
import { finishOnboardingAction } from "@/server/actions/account";
import { putMe, useMe } from "@/state/me-store";
import { callServer } from "@/state/saved-records";
import { toast } from "@/state/toasts";
import { putProfile, putReportingCurrency, useWorkspace } from "@/state/workspace-store";
import { browserZone, TimeZoneSelect } from "./time-zone-select";

/** The welcome window of a new public account. Everything in it is optional and can be changed in Settings. Closing it asks again next time; Skip does not. */
export function WelcomeWindow() {
  const me = useMe();
  const { reportingCurrency } = useWorkspace();
  const [closed, setClosed] = useState(false);
  const [busy, setBusy] = useState<"save" | "skip" | null>(null);
  const [error, setError] = useState("");
  if (!me.ready || !me.publicAccount || me.onboarding !== "pending" || closed) return null;

  async function finish(input: Parameters<typeof finishOnboardingAction>[0], currency = "") {
    if (busy) return;
    setBusy(input === null ? "skip" : "save");
    setError("");
    const result = await callServer(() => finishOnboardingAction(input));
    setBusy(null);
    if (!result.ok) return setError(result.error);
    if (result.data) {
      const { firstName, lastName, username, ...details } = result.data;
      putProfile(details);
      if (currency) putReportingCurrency(currency);
      toast("Profile saved");
      putMe({ firstName, lastName, username });
    }
    putMe({ onboarding: "done" });
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const currency = formText(form, "welcomeCurrency");
    void finish(
      {
        profile: {
          firstName: formText(form, "welcomeFirst"), lastName: formText(form, "welcomeLast"), username: formText(form, "welcomeUsername"),
          country: formText(form, "welcomeCountry"), timezone: formText(form, "welcomeZone"), displayName: "", style: "", bio: "",
        },
        currency,
        heardFrom: formText(form, "welcomeHeard"),
      },
      currency,
    );
  }
  return (
    <ModalDialog title="Welcome to TradeAxis" description="Every field is optional. You can change them later in Settings." onClose={() => setClosed(true)} testId="welcome">
      <form onSubmit={submit} autoComplete="on">
        <div className="profile-fields">
          <TextField id="welcomeFirst" label="First name" autoComplete="given-name" maxLength={NAME_MAX} />
          <TextField id="welcomeLast" label="Last name" autoComplete="family-name" maxLength={NAME_MAX} />
          <TextField id="welcomeUsername" label="Username" autoComplete="nickname" autoCapitalize="none" spellCheck={false} maxLength={21} help="3 to 20 letters, digits or underscores." />
          <TextField id="welcomeCountry" label="Country" autoComplete="country-name" maxLength={80} />
          <Field label="Reporting currency" htmlFor="welcomeCurrency">
            <NativeSelect id="welcomeCurrency" name="welcomeCurrency" defaultValue={reportingCurrency} options={toOptions(SUPPORTED_CURRENCIES)} />
          </Field>
          <Field label="Time zone" htmlFor="welcomeZone">
            <TimeZoneSelect id="welcomeZone" value={browserZone()} />
          </Field>
          <Field label="How did you hear about TradeAxis?" htmlFor="welcomeHeard" full>
            <NativeSelect id="welcomeHeard" name="welcomeHeard" defaultValue="" options={[{ value: "", label: "Choose an answer" }, ...HEARD_FROM]} />
          </Field>
        </div>
        <p className="mt-3 mb-0 text-xs text-muted-foreground">A profile picture can be added in Settings.</p>
        <p role="alert" className="mt-2 mb-0 text-[13px] text-negative empty:hidden">{error}</p>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <Button busy={busy === "skip"} disabled={busy !== null} onClick={() => void finish(null)}>Skip</Button>
          <Button type="submit" variant="primary" busy={busy === "save"} disabled={busy !== null}>{busy === "save" ? "Saving…" : "Save and continue"}</Button>
        </div>
      </form>
    </ModalDialog>
  );
}

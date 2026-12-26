"use client";

import { useState, type FormEvent } from "react";
import { TimeZoneSelect } from "@/components/onboarding/time-zone-select";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, formText, TextField } from "@/components/ui/field";
import { Input, Textarea } from "@/components/ui/input";
import { NAME_MAX } from "@/lib/onboarding";
import { MAX_BIO } from "@/lib/profile";
import { saveProfileAction } from "@/server/actions/account";
import { putMe, useMe } from "@/state/me-store";
import { callServer } from "@/state/saved-records";
import { DEFAULT_PROFILE, putProfile, useWorkspace } from "@/state/workspace-store";

/** P2K.5: the profile of a signed-in user, saved on the server. The sign-in address is shown, never changed here. */
export function PersonalProfile() {
  const { profile } = useWorkspace();
  const me = useMe();
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState({ error: false, text: "" });

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const form = new FormData(e.currentTarget);
    setBusy(true);
    setMessage({ error: false, text: "" });
    const result = await callServer(() =>
      saveProfileAction({
        firstName: formText(form, "firstName"), lastName: formText(form, "lastName"), username: formText(form, "username"), displayName: formText(form, "displayName"),
        country: formText(form, "country"), style: formText(form, "style"), timezone: formText(form, "timezone"), bio: formText(form, "bio"),
      }),
    );
    setBusy(false);
    // A refused save keeps what was typed.
    if (!result.ok) return setMessage({ error: true, text: `Not saved. ${result.error}` });
    const { firstName, lastName, username, ...details } = result.data;
    putMe({ firstName, lastName, username });
    putProfile(details);
    setRevision(revision + 1);
    setMessage({ error: false, text: "Profile saved." });
  }
  const shown = (key: "displayName") => (profile[key] === DEFAULT_PROFILE[key] ? "" : profile[key]);
  return (
    <Card className="panel profile-form">
      <h2>Personal information</h2>
      <p className="form-sub">Only you can see this. Every field is optional.</p>
      <form onSubmit={submit}>
        <div className="profile-fields" key={`${me.ready}-${revision}`}>
          <TextField id="firstName" label="First name" autoComplete="given-name" defaultValue={me.firstName} maxLength={NAME_MAX} />
          <TextField id="lastName" label="Last name" autoComplete="family-name" defaultValue={me.lastName} maxLength={NAME_MAX} />
          <TextField id="username" label="Username" autoCapitalize="none" spellCheck={false} defaultValue={me.username} maxLength={21} help="3 to 20 letters, digits or underscores." />
          <TextField id="displayName" label="Display name" defaultValue={shown("displayName")} placeholder="Trading alias" maxLength={40} />
          <Field label="Email address" htmlFor="profEmail" help="Your sign-in address. It does not change here.">
            <Input id="profEmail" type="email" value={profile.email} readOnly />
          </Field>
          <TextField id="country" label="Country / location" autoComplete="country-name" defaultValue={profile.country} maxLength={80} />
          <TextField id="style" label="Trading style" defaultValue={profile.style} placeholder="Day trading, swing trading…" maxLength={80} />
          <Field label="Time zone" htmlFor="timezone" help="Saved as your preference. Trading days still follow Asia/Manila.">
            <TimeZoneSelect id="timezone" value={profile.timezone} />
          </Field>
          <Field label="Trader bio" htmlFor="bio" help={`Up to ${MAX_BIO} characters.`} full>
            <Textarea id="bio" name="bio" maxLength={MAX_BIO} defaultValue={profile.bio} />
          </Field>
        </div>
        <div className="profile-actions">
          <span className={message.error ? "profile-status negative" : "profile-status"} role={message.error ? "alert" : "status"}>
            {message.text}
          </span>
          <div className="flex gap-2">
            <Button disabled={busy} onClick={() => (setRevision(revision + 1), setMessage({ error: false, text: "" }))}>Cancel</Button>
            <Button type="submit" variant="primary" busy={busy}>{busy ? "Saving…" : "Save changes"}</Button>
          </div>
        </div>
      </form>
    </Card>
  );
}

"use client";

import { Input, Textarea } from "@/components/ui/input";
import { Card } from "@/components/ui/card";
import { useState, type FormEvent } from "react";
import { Notice } from "@/components/common/primitives";
import { FileUploader } from "@/components/common/private-file";
import { ProfilePhoto } from "@/components/layout/sidebar";
import { Button } from "@/components/ui/button";
import { Field, formText, TextField } from "@/components/ui/field";
import { IMAGE_ACCEPT } from "@/lib/files";
import { PERSONAL } from "@/lib/mode";
import { cleanProfile, MAX_BIO, MAX_PHOTO_MB, readProfilePhoto } from "@/lib/profile";
import { removeFileAction } from "@/server/actions/files";
import { PersonalProfile } from "./personal-profile";
import { callServer } from "@/state/saved-records";
import { putProfilePhoto, saveProfile, useWorkspace } from "@/state/workspace-store";

export function ProfileSettings() {
  const { profile, hydrated, unsaved } = useWorkspace();
  const [status, setStatus] = useState("");
  /** Remounts the fields, so they show the saved profile again. */
  const [revision, setRevision] = useState(0);

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const stored = saveProfile(
      cleanProfile({
        name: formText(form, "profName"),
        displayName: formText(form, "profDisplay"),
        email: formText(form, "profEmail"),
        country: formText(form, "profCountry"),
        style: formText(form, "profStyle"),
        timezone: formText(form, "profTimezone"),
        bio: formText(form, "profBio"),
      }),
    );
    setRevision(revision + 1);
    setStatus(stored ? "Profile changes saved in this browser." : "Profile changes saved for this session only.");
  }

  function cancel() {
    setRevision(revision + 1);
    setStatus("");
  }

  /** Photo changes save at once and leave unsaved text in the form alone. */
  async function upload(input: HTMLInputElement) {
    const file = input.files?.[0];
    if (!file) return;
    const result = await readProfilePhoto(file);
    input.value = "";
    if ("error" in result) return setStatus(result.error);
    setStatus(saveProfile({ photo: result.photo }) ? "Profile image saved locally." : "Photo saved for this session only.");
  }

  /** Personal (P2H): the stored photo is deleted and the initials come back. Name, email and sign-in never change here. */
  async function removeStoredPhoto() {
    const fileId = profile.photoFileId;
    if (!fileId || !window.confirm("Remove your profile photo? The stored image is deleted and your initials are shown instead.")) return;
    setStatus("Removing…");
    const result = await callServer(() => removeFileAction(fileId));
    if (!result.ok) return setStatus(`Not removed. ${result.error}`);
    putProfilePhoto(undefined);
    setStatus(result.data.objectRemoved ? "Profile photo removed." : "Profile photo removed. Deleting the stored image is queued and will be retried.");
  }

  const removePhoto = () =>
    PERSONAL ? void removeStoredPhoto() : setStatus(saveProfile({ photo: "" }) ? "Profile photo removed." : "Photo removed for this session.");

  const idleStatus = unsaved.includes("profile")
    ? "Browser storage unavailable; edits remain for this session."
    : "Changes are saved locally when you choose Save changes.";

  return (
    <>
      <Notice>
        <b>Trader profile</b>{" "}
        {PERSONAL
          ? "Your profile is saved in your private workspace. The photo is saved at once, the other details when you choose Save changes."
          : "Edits are stored in this browser preview only; no authenticated account or email address is changed on Supabase."}
      </Notice>
      <div className="profile-layout">
        <Card className="panel profile-card">
          <div className="profile-avatar-large">
            <ProfilePhoto photo={profile.photo} name={profile.name} fileId={profile.photoFileId} />
          </div>
          <h2>{profile.name}</h2>
          <p>{profile.displayName}</p>
          <p>{profile.email || "No email provided"}</p>
          {PERSONAL ? (
            <FileUploader
              id="profilePhotoUpload"
              purpose="profile"
              targetId={null}
              label={profile.photoFileId ? "Replace profile image" : "Upload profile image"}
              onSaved={(result) => {
                if (result.purpose !== "profile") return;
                putProfilePhoto(result.file.id);
                setStatus(result.replaced ? "Profile photo replaced." : "Profile photo saved.");
              }}
            />
          ) : (
            <>
              <Input type="file" accept={IMAGE_ACCEPT} aria-label="Upload profile image" onChange={(e) => upload(e.currentTarget)} />
              <span className="muted photo-help">{`PNG, JPG, WEBP or GIF · up to ${MAX_PHOTO_MB} MB`}</span>
            </>
          )}
          <Button size="small" onClick={removePhoto} disabled={PERSONAL ? !profile.photoFileId : !profile.photo}>
            Remove photo
          </Button>
          {PERSONAL && (
            <span className="profile-status mt-2 block" role="status">
              {status}
            </span>
          )}
        </Card>
        {PERSONAL ? <PersonalProfile /> : (
        <Card className="panel profile-form">
          <h2>Personal information</h2>
          <p className="form-sub">Update the identity shown inside your private trading workspace.</p>
          <form onSubmit={submit}>
            <div className="profile-fields" key={`${hydrated}-${revision}`}>
              <TextField id="profName" label="Full name" defaultValue={profile.name} placeholder="Your full name" maxLength={80} />
              <TextField id="profDisplay" label="Display name" defaultValue={profile.displayName} placeholder="Trading alias" maxLength={40} />
              <TextField
                id="profEmail"
                label="Email address"
                type="email"
                defaultValue={profile.email}
                placeholder="you@example.com"
                help="Profile contact email only in this preview."
              />
              <TextField id="profCountry" label="Country / location" defaultValue={profile.country} placeholder="Philippines" maxLength={80} />
              <TextField
                id="profStyle"
                label="Trading style"
                defaultValue={profile.style}
                placeholder="Day trading, swing trading…"
                maxLength={80}
              />
              <TextField
                id="profTimezone"
                label="Timezone displayed"
                defaultValue={profile.timezone}
                placeholder="Asia/Manila"
                maxLength={80}
                help="Profile preference; the preview calendar remains Asia/Manila."
              />
              <Field label="Trader bio" htmlFor="profBio" help={`Up to ${MAX_BIO} characters.`} full>
                <Textarea
                  id="profBio"
                  name="profBio"
                  maxLength={MAX_BIO}
                  defaultValue={profile.bio}
                  placeholder="Write a short bio about your trading background, goals and approach."
                />
              </Field>
            </div>
            <div className="profile-actions">
              <span className="profile-status" role="status">
                {status || idleStatus}
              </span>
              <div className="flex gap-2">
                <Button onClick={cancel}>Cancel</Button>
                <Button type="submit" variant="primary">
                  Save changes
                </Button>
              </div>
            </div>
          </form>
        </Card>
        )}
      </div>
    </>
  );
}

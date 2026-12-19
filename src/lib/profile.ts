import type { TraderProfile } from "@/lib/domain/types";
import { IMAGE_TYPES, matchesType, MEGABYTE, readAsDataUrl } from "@/lib/files";

export const MAX_PHOTO_MB = 2;
export const MAX_BIO = 500;

export type ProfileDetails = Omit<TraderProfile, "photo">;

/** Trims every value and restores the V13 default where one is required. */
export function cleanProfile(input: ProfileDetails): ProfileDetails {
  return {
    name: input.name.trim() || "My Trading Profile",
    displayName: input.displayName.trim() || "Trader",
    email: input.email.trim(),
    country: input.country.trim(),
    style: input.style.trim(),
    timezone: input.timezone.trim() || "Asia/Manila",
    bio: input.bio.trim().slice(0, MAX_BIO),
  };
}

export async function readProfilePhoto(
  file: File,
  read: (file: File) => Promise<string> = readAsDataUrl,
): Promise<{ error: string } | { photo: string }> {
  if (!IMAGE_TYPES.includes(file.type) || file.size > MAX_PHOTO_MB * MEGABYTE) {
    return { error: `Choose a supported image up to ${MAX_PHOTO_MB} MB.` };
  }
  try {
    const photo = await read(file);
    if (matchesType(photo, file.type)) return { photo };
  } catch {
    // Reported below.
  }
  return { error: "Could not read the selected image." };
}

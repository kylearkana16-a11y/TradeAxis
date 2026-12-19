import { expect, test } from "vitest";
import { cleanProfile, readProfilePhoto } from "@/lib/profile";

const details = { name: " Ana Cruz ", displayName: " Axis ", email: "", country: "", style: "", timezone: " ", bio: "x".repeat(600) };

test("profile details are trimmed, limited and fall back to the defaults", () => {
  const saved = cleanProfile(details);
  expect(saved).toMatchObject({ name: "Ana Cruz", displayName: "Axis", timezone: "Asia/Manila" });
  expect(saved.bio).toHaveLength(500);
  expect(cleanProfile({ ...details, name: "  ", displayName: "" })).toMatchObject({ name: "My Trading Profile", displayName: "Trader" });
});

test("profile photos need an accepted type, size and matching content", async () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAA";
  const photo = (type: string, size = 10) => new File([new Uint8Array(size)], "a", { type });
  expect(await readProfilePhoto(photo("image/png"), async () => png)).toEqual({ photo: png });
  const limit = { error: "Choose a supported image up to 2 MB." };
  expect(await readProfilePhoto(photo("image/svg+xml"), async () => png)).toEqual(limit);
  expect(await readProfilePhoto(photo("image/png", 2 * 1024 * 1024 + 1), async () => png)).toEqual(limit);
  const unreadable = { error: "Could not read the selected image." };
  expect(await readProfilePhoto(photo("image/png"), async () => "data:image/png;base64,PGh0bWw+")).toEqual(unreadable);
  expect(await readProfilePhoto(photo("image/png"), () => Promise.reject(new Error("x")))).toEqual(unreadable);
});

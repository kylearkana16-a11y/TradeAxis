import type { Result } from "@/server/actions/results";

/** Calls a server action. A lost connection is a failure like any other: nothing is claimed as saved. */
export async function callServer<T>(action: () => Promise<Result<T>>): Promise<Result<T>> {
  try {
    return await action();
  } catch {
    return { ok: false, code: "unavailable", error: "The server could not be reached. Nothing was saved. Check the connection and try again." };
  }
}

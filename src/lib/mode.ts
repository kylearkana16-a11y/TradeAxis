/**
 * Personal mode has real sign-in and starts empty. Everything else is the demo: synthetic records, no session, no database.
 * Next.js writes the value into the build, so one build is always one mode and a demo build can never open the owner's workspace.
 */
export const PERSONAL = process.env.NEXT_PUBLIC_APP_MODE === "personal";

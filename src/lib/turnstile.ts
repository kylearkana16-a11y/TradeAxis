/** P2K.6: what the page and the server agree on for the bot check. */
export const BOT_FIELD = "cf-turnstile-response";
/** Bound into the token, so one made for a form works only for that form. */
export type BotAction = "sign-in" | "sign-in-code" | "recovery" | "register";

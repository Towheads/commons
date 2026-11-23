/** The launchd label of the bot's per-user LaunchAgent. */
export const LABEL = "com.towheads.commons-bot";
/** The service definition, under the operator's home. */
export const PLIST = `Library/LaunchAgents/${LABEL}.plist`;
/** Where launchd writes the bot's stdout and stderr, inside the clone. */
export const LOG = ".commons/bot.log";

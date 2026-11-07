import { join } from "node:path";

/** The launchd label of the per-user LaunchAgent. */
export const LABEL = "com.towheads.commons-daemon";
/** The service definition, under the member's home. */
export const PLIST = `Library/LaunchAgents/${LABEL}.plist`;
/** The Unix socket the unread count is served on, inside the clone. */
export const SOCKET = ".commons/daemon.sock";
/** Where the daemon, and launchd for it, write errors, inside the clone. */
export const LOG = ".commons/daemon.log";
/** The fetch loop's period. */
export const FETCH_EVERY_MS = 10 * 60 * 1000;

export const socketPath = (clone: string): string => join(clone, SOCKET);
export const logPath = (clone: string): string => join(clone, LOG);

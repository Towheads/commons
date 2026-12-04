import { request as httpsRequest } from "node:https";

/** Sends one note's JSON to `url`; true only when the reply is a 2xx. Never throws. */
export type Transport = (url: string, body: string) => Promise<boolean>;

export const TIMEOUT_MS = 3000;

type Request = typeof httpsRequest;

/**
 * One HTTPS POST with a JSON body and no header of ours but `Content-Type`; any 2xx reply is
 * delivered, anything else, a failure, or no reply within three seconds is not. `request` is
 * injectable so the tests need no network.
 */
export function makeTransport(request: Request = httpsRequest): Transport {
  return (url, body) =>
    new Promise<boolean>((resolve) => {
      try {
        if (new URL(url).protocol !== "https:") return resolve(false);
        const req = request(
          url,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: AbortSignal.timeout(TIMEOUT_MS),
          },
          (res) => {
            res.resume();
            const code = res.statusCode ?? 0;
            resolve(code >= 200 && code < 300);
          },
        );
        req.on("error", () => resolve(false));
        req.end(body);
      } catch {
        resolve(false);
      }
    });
}

export const httpsTransport: Transport = makeTransport();

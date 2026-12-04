import { GOOGLE_CLIENT_ID } from "./config";

// The small part of Google Identity Services this page uses.
// https://developers.google.com/identity/gsi/web/reference/js-reference
type GoogleIdentity = {
  accounts: {
    id: {
      initialize: (options: {
        client_id: string;
        callback: (response: { credential: string }) => void;
        auto_select?: boolean;
      }) => void;
      renderButton: (
        parent: HTMLElement,
        options: Record<string, string | number>,
      ) => void;
      prompt: () => void;
      disableAutoSelect: () => void;
    };
  };
};

declare global {
  interface Window {
    google?: GoogleIdentity;
  }
}

export type Session = {
  /** Google ID token, exchanged with Cognito for AWS credentials */
  token: string;
  email: string;
  /** Milliseconds since the epoch */
  expiresAt: number;
};

const STORAGE_KEY = "xmas-google-id-token";
// Treat the token as expired a little early so a request never races its expiry
const EXPIRY_MARGIN_MS = 60_000;

const parseToken = (token: string): Session => {
  const base64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0));
  const claims = JSON.parse(new TextDecoder().decode(bytes)) as {
    email: string;
    exp: number;
  };
  return {
    token,
    email: claims.email.toLowerCase(),
    expiresAt: claims.exp * 1000 - EXPIRY_MARGIN_MS,
  };
};

export const loadStoredSession = (): Session | null => {
  const token = localStorage.getItem(STORAGE_KEY);
  if (!token) {
    return null;
  }
  try {
    const session = parseToken(token);
    if (session.expiresAt > Date.now()) {
      return session;
    }
  } catch {
    // Fall through and discard a token we can't read
  }
  localStorage.removeItem(STORAGE_KEY);
  return null;
};

export const forgetSession = (): void => {
  localStorage.removeItem(STORAGE_KEY);
};

let googleLoaded: Promise<GoogleIdentity> | undefined;
let onCredential: (session: Session) => void = () => {};

/**
 * Loads the Google script once and initializes it once; later calls only swap
 * in a new sign-in handler.
 */
export const loadGoogle = (
  handler: (session: Session) => void,
): Promise<GoogleIdentity> => {
  onCredential = handler;
  googleLoaded ??= new Promise<GoogleIdentity>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.onload = () => {
      const google = window.google!;
      google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        // Returning visitors are signed straight back in
        auto_select: true,
        callback: ({ credential }) => {
          localStorage.setItem(STORAGE_KEY, credential);
          onCredential(parseToken(credential));
        },
      });
      resolve(google);
    };
    script.onerror = () => {
      googleLoaded = undefined;
      reject(new Error("Couldn't load Google sign-in"));
    };
    document.head.appendChild(script);
  });
  return googleLoaded;
};

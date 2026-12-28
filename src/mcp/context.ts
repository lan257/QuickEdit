export interface Context {
  path: string;
  text: string;
  revision: string;
  client: string;
  history: boolean;
  check(): Promise<void>;
}

export async function revisionOf(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

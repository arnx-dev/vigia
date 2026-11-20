export type Kind = "deprecated" | "removed" | "changed" | "added" | "sunset" | "other";

export interface Endpoint {
  method: string; // "GET"... or "*"
  path: string; // normalized
}

export interface Vendor {
  id: string;
  name: string;
  docs: {
    url: string;
    mode: "page" | "links";
    entryLink?: string; // regex, links mode
    linkLine?: string; // regex, links mode: a link is read only when an index line holding it matches
  }[];
  hosts: string[]; // "api.stripe.com"
  sdk?: { package: string; aliases?: string[] /* other npm names of the same SDK */; methods: Record<string, string> }; // "checkout.sessions.create": "POST /v1/checkout/sessions"
  resources?: Record<string, string[]>; // "Checkout Sessions": ["/v1/checkout/sessions"]
  versionPin?: { property: string; header: string }; // apiVersion / Stripe-Version
}

export interface ChangeEntry {
  id: string;
  vendor: string;
  date: string; // YYYY-MM-DD
  title: string;
  kind: Kind;
  breaking: boolean;
  endpoints: Endpoint[];
  replacements: Endpoint[]; // new homes of changed endpoints; never matched against code
  resources: string[];
  fields: string[]; // parameter or field names the change concerns
  events: string[]; // webhook event names the change concerns; `a.b.*` covers a family
  api_version: string | null;
  scope_prefix: string | null;
  exceptions: string[]; // paths the page says a scope-wide change does not cover
  sunset_date: string | null;
  quote: string;
  url: string;
}

export interface CallSite {
  vendor: string;
  via: "url" | "sdk" | "version" | "event" | "read";
  method: string;
  path: string | null;
  argKeys: string[] | null; // property names in the call arguments; null = unknown or not a call
  keyLines?: Record<string, number>; // first line of each argKey
  sdkMethod?: string;
  version?: string;
  event?: string; // webhook event name, for via "event"
  field?: string; // field read from an object, for via "read"
  file: string;
  line: number;
  endLine: number; // last line of the call expression
  snippet: string;
}

export interface Finding {
  id: string; // `${entry.id}@${file}:${line}`
  entry: ChangeEntry;
  site: CallSite; // for a field entry, site.line is the matched key's line
  callLine?: number; // first line of the call, when site.line was moved to a key
  failing: boolean;
  reason: string;
  daysLeft: number | null;
}

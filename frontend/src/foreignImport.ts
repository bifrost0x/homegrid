/**
 * Converts dashboard configurations from Homepage, Homer and Dashy into the
 * simple { apps: [...] } import list the server already accepts. Only links
 * are carried over: widgets, layout and theme options have no HomeGrid
 * equivalent. The server validates every converted application again.
 */

export type ForeignFormat = "Homepage" | "Homer" | "Dashy";

export type ImportedApp = {
  name: string;
  url: string;
  category: string;
  icon: string;
  description: string;
};

export type ParsedConfiguration = {
  data: unknown;
  format?: ForeignFormat;
  /** Entries without a usable HTTP(S) link, such as widgets or templates. */
  skipped: number;
};

// Byte limits mirror the server's validation of names and descriptions.
const NAME_BYTES = 100;
const CATEGORY_BYTES = 80;
const DESCRIPTION_BYTES = 500;
const DEFAULT_CATEGORY = "General";
// The server imports at most this many applications at once. Stopping here
// also bounds the work for YAML anchors reused many times, which expand a
// small file into a huge list.
export const MAX_IMPORT_APPS = 5000;
const MAX_SKIPPED_ENTRIES = 50000;

const encoder = new TextEncoder();

function clip(value: unknown, maxBytes: number) {
  if (typeof value !== "string") return "";
  // Every code point takes at least one byte, so start from at most maxBytes.
  const points = Array.from(value.replace(/\s+/g, " ").trim()).slice(
    0,
    maxBytes,
  );
  while (encoder.encode(points.join("")).length > maxBytes) points.pop();
  return points.join("").trimEnd();
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

/** The single key of a { name: value } entry, as used by Homepage. */
function single(value: unknown): [string, unknown] | undefined {
  const entry = record(value);
  if (!entry) return undefined;
  const keys = Object.keys(entry);
  return keys.length === 1 ? [keys[0], entry[keys[0]]] : undefined;
}

function link(value: unknown) {
  if (typeof value !== "string") return undefined;
  // Unresolved Homepage templates such as {{HOMEPAGE_VAR_URL}} would survive
  // URL normalization percent-encoded and create a broken application.
  if (/\{\{|\}\}/.test(value)) return undefined;
  try {
    const url = new URL(value.trim());
    if (
      (url.protocol !== "http:" && url.protocol !== "https:") ||
      !url.hostname ||
      url.username ||
      url.password
    )
      return undefined;
    return url.href;
  } catch {
    return undefined;
  }
}

class Collector {
  apps: ImportedApp[] = [];
  skipped = 0;

  add(name: unknown, href: unknown, category: unknown, description: unknown) {
    const url = link(href);
    if (!url) {
      this.skip();
      return;
    }
    if (this.apps.length >= MAX_IMPORT_APPS)
      throw new Error(
        `This configuration lists more than ${MAX_IMPORT_APPS} applications. HomeGrid imports at most ${MAX_IMPORT_APPS} at once; split the file and import the parts one at a time.`,
      );
    this.apps.push({
      name: clip(name, NAME_BYTES) || new URL(url).hostname,
      url,
      category: clip(category, CATEGORY_BYTES) || DEFAULT_CATEGORY,
      icon: "",
      description: clip(description, DESCRIPTION_BYTES),
    });
  }

  skip() {
    if (++this.skipped > MAX_SKIPPED_ENTRIES)
      throw new Error(
        "This configuration has too many entries without a link to import.",
      );
  }
}

// Homepage: services.yaml and bookmarks.yaml are lists of { Group: [...] }.
// A group lists { Name: { href, description } } services, { Name: [{ href }] }
// bookmarks or nested { Subgroup: [...] } groups. A placeholder group without
// entries ("- Planned:") parses as null and is skipped.
function homepageGroupItems(group: unknown) {
  const entry = single(group);
  if (!entry) return undefined;
  return Array.isArray(entry[1])
    ? entry[1]
    : entry[1] === null
      ? []
      : undefined;
}
function isHomepage(value: unknown): value is unknown[] {
  return (
    Array.isArray(value) &&
    value.some((group) => Array.isArray(single(group)?.[1])) &&
    value.every((group) => homepageGroupItems(group) !== undefined)
  );
}

// A nested group entry maps its name to a service or a list; a bookmark's
// { href } object maps a key to a plain string instead.
function isGroupEntry(value: unknown) {
  const entry = single(value);
  return !!entry && typeof entry[1] === "object" && entry[1] !== null;
}

function homepageGroup(out: Collector, category: string, items: unknown[]) {
  for (const item of items) {
    const entry = single(item);
    if (!entry) {
      out.skip();
      continue;
    }
    const [name, body] = entry;
    const service = record(body);
    if (service) {
      out.add(name, service.href, category, service.description);
    } else if (Array.isArray(body) && body.some(isGroupEntry)) {
      homepageGroup(out, name, body);
    } else if (Array.isArray(body) && record(body[0])) {
      const bookmark = record(body[0])!;
      out.add(name, bookmark.href, category, bookmark.description);
    } else {
      out.skip();
    }
  }
}

function fromHomepage(groups: unknown[]) {
  const out = new Collector();
  for (const group of groups) {
    const [name] = single(group)!;
    homepageGroup(out, name, homepageGroupItems(group)!);
  }
  return out;
}

// Homer: config.yml with services: [{ name, items: [{ name, subtitle, url }] }].
// Dashy: conf.yml with sections: [{ name, items: [{ title, description, url }] }].
function fromSections(
  sections: unknown[],
  title: "name" | "title",
  description: "subtitle" | "description",
) {
  const out = new Collector();
  for (const value of sections) {
    const section = record(value);
    if (!section || !Array.isArray(section.items)) {
      out.skip();
      continue;
    }
    for (const item of section.items) {
      const entry = record(item);
      if (!entry) {
        out.skip();
        continue;
      }
      out.add(entry[title], entry.url, section.name, entry[description]);
    }
  }
  return out;
}

/** Converts a parsed foreign configuration, or returns undefined. */
export function convertForeignConfig(
  value: unknown,
): ParsedConfiguration | undefined {
  let format: ForeignFormat;
  let out: Collector;
  const object = record(value);
  if (isHomepage(value)) {
    format = "Homepage";
    out = fromHomepage(value);
  } else if (object && Array.isArray(object.services)) {
    format = "Homer";
    out = fromSections(object.services, "name", "subtitle");
  } else if (object && Array.isArray(object.sections)) {
    format = "Dashy";
    out = fromSections(object.sections, "title", "description");
  } else {
    return undefined;
  }
  if (out.apps.length === 0)
    throw new Error(
      `This ${format} configuration contains no applications with an HTTP or HTTPS link.`,
    );
  return { data: { apps: out.apps }, format, skipped: out.skipped };
}

const unsupported =
  "Choose a HomeGrid backup or a Homepage, Homer or Dashy configuration.";

// Top-level keys of a HomeGrid backup; the simple list uses only "apps".
const homeGridKeys = new Set(["version", "apps", "categories", "settings"]);

/**
 * Whether JSON looks like HomeGrid's own format. Other dashboards' exports
 * (Homarr boards also carry an "apps" list) have further keys and would only
 * get a decoder message from the server.
 */
function isHomeGridData(value: unknown) {
  const object = record(value);
  return !!object && Object.keys(object).every((key) => homeGridKeys.has(key));
}

function fromJson(value: unknown): ParsedConfiguration {
  // HomeGrid data goes to the server unchanged, so its messages stay exact.
  if (isHomeGridData(value)) return { data: value, skipped: 0 };
  const converted = convertForeignConfig(value);
  if (converted) return converted;
  throw new Error(
    "This JSON file comes from a format HomeGrid cannot import. " + unsupported,
  );
}

/**
 * Reads a HomeGrid backup (JSON) or a Homepage, Homer or Dashy configuration
 * (YAML, or the same structure saved as JSON).
 */
export async function parseConfiguration(
  text: string,
  fileName: string,
): Promise<ParsedConfiguration> {
  if (/\.json$/i.test(fileName)) {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch {
      throw new SyntaxError("This file is not valid JSON.");
    }
    return fromJson(value);
  }
  // A backup saved without its extension still starts with "{". YAML flow
  // style ("{services: [...]}") starts the same way, so fall back to YAML.
  if (/^\s*\{/.test(text)) {
    try {
      return fromJson(JSON.parse(text));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
    }
  }
  const { parse } = await import("yaml");
  let value: unknown;
  try {
    // maxAliasCount rejects nested alias bombs; reuse of one large anchor is
    // bounded by MAX_IMPORT_APPS while converting.
    value = parse(text, { maxAliasCount: 100, uniqueKeys: false });
  } catch {
    throw new Error("This file is not valid JSON or YAML.");
  }
  const converted = convertForeignConfig(value);
  if (!converted) throw new Error(unsupported);
  return converted;
}

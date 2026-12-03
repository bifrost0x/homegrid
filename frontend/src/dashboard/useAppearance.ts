import { useEffect, useState } from "react";
import type { Settings } from "../lib";
import { appearanceStyle } from "../themes";

const customProperties = [
  "--accent",
  "--accent-soft",
  "--accent-text",
  "--custom-ink-light",
  "--custom-ink-dark",
] as const;

const cacheKey = "homegrid:appearance";

/**
 * The colors of the last dashboard, applied before the first render so the
 * sign-in screen and the loading state match it. Only the color scheme is
 * kept: no title or background, which may be private.
 */
interface CachedAppearance {
  theme: string;
  accent: string;
  design: string;
  properties: Record<string, string>;
}

function systemDark() {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

function resolveTheme(theme: string, dark: boolean) {
  return theme === "system" ? (dark ? "dark" : "light") : theme;
}

/** Keeps every theme-color meta in step with the page background. */
function syncThemeColor() {
  const page = getComputedStyle(document.documentElement)
    .getPropertyValue("--page")
    .trim();
  if (!page) return;
  for (const meta of document.querySelectorAll<HTMLMetaElement>(
    'meta[name="theme-color"]',
  ))
    meta.content = page;
}

function apply(appearance: CachedAppearance, dark: boolean) {
  const root = document.documentElement;
  root.dataset.theme = resolveTheme(appearance.theme, dark);
  root.dataset.accent = appearance.accent;
  root.dataset.design = appearance.design;
  for (const key of customProperties) {
    const value = appearance.properties[key];
    if (value) root.style.setProperty(key, value);
    else root.style.removeProperty(key);
  }
  syncThemeColor();
}

/**
 * Applies the cached appearance, if any, before React renders. Without one,
 * the stylesheet follows the system color scheme.
 */
export function applyCachedAppearance() {
  let cached: CachedAppearance | undefined;
  try {
    const raw = localStorage.getItem(cacheKey);
    if (raw) cached = JSON.parse(raw) as CachedAppearance;
  } catch {
    return;
  }
  if (
    !cached ||
    typeof cached.theme !== "string" ||
    typeof cached.accent !== "string" ||
    typeof cached.design !== "string" ||
    typeof cached.properties !== "object" ||
    cached.properties === null
  )
    return;
  apply(cached, systemDark());
}

function useSystemDark() {
  const [dark, setDark] = useState(systemDark);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const change = () => setDark(media.matches);
    media.addEventListener("change", change);
    return () => media.removeEventListener("change", change);
  }, []);
  return dark;
}

/**
 * Applies saved appearance settings to the document root and title. While
 * the settings are still loading, the page keeps what is already applied
 * (the cached appearance or the system scheme) instead of the defaults.
 */
export function useAppearance(settings: Settings, loaded = true) {
  const dark = useSystemDark();
  useEffect(() => {
    if (!loaded) return;
    const customStyle = appearanceStyle(settings);
    const appearance: CachedAppearance = {
      theme: settings.theme,
      accent: settings.accent,
      design: settings.design,
      properties: Object.fromEntries(
        customProperties.flatMap((key) => {
          const value = customStyle[key as keyof typeof customStyle];
          return value ? [[key, String(value)]] : [];
        }),
      ),
    };
    apply(appearance, dark);
    document.title = settings.title + " · HomeGrid";
    try {
      localStorage.setItem(cacheKey, JSON.stringify(appearance));
    } catch {
      // Private windows may refuse storage; the cache is only a convenience.
    }
  }, [settings, loaded, dark]);
}

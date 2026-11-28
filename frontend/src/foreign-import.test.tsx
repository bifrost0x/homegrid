import { describe, expect, it, vi, afterEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { convertForeignConfig, parseConfiguration } from "./foreignImport";
import { SettingsPanel } from "./Settings";
import { defaults } from "./lib";

afterEach(() => vi.unstubAllGlobals());

const homepage = `
- Media:
    - Jellyfin:
        href: https://jellyfin.home.arpa
        description: Films and series
        icon: jellyfin.png
    - Sonarr:
        href: "{{HOMEPAGE_VAR_SONARR_URL}}"
        widget:
          type: sonarr
    - NAS:
        href: https://nas.home.arpa/{{HOMEPAGE_VAR_PATH}}
    - Search:
        href: https://search.home.arpa/?token={{HOMEPAGE_VAR_TOKEN}}
    - Downloads:
        - qBittorrent:
            href: http://192.168.1.20:8080
- Developer:
    - Gitea:
        - abbr: GT
          href: https://git.home.arpa/
    - Docs:
        - href: https://docs.home.arpa
`;

const homer = `
title: Lab
services:
  - name: Infrastructure
    items:
      - name: Proxmox
        subtitle: Hypervisor
        url: https://pve.home.arpa:8006
        logo: assets/tools/proxmox.png
      - name: Broken
        url: javascript:alert(1)
  - name: Empty
`;

const dashy = `
pageInfo:
  title: Home
sections:
  - name: Monitoring
    items:
      - title: Grafana
        description: Dashboards
        url: https://grafana.home.arpa
        icon: hl-grafana
      - title: Credentials
        url: https://admin:secret@router.home.arpa
`;

describe("foreign dashboard configurations", () => {
  it("converts Homepage services, nested groups and bookmarks", async () => {
    const result = await parseConfiguration(homepage, "services.yaml");
    expect(result.format).toBe("Homepage");
    expect(result.data).toEqual({
      apps: [
        {
          name: "Jellyfin",
          url: "https://jellyfin.home.arpa/",
          category: "Media",
          icon: "",
          description: "Films and series",
        },
        {
          name: "qBittorrent",
          url: "http://192.168.1.20:8080/",
          category: "Downloads",
          icon: "",
          description: "",
        },
        {
          name: "Gitea",
          url: "https://git.home.arpa/",
          category: "Developer",
          icon: "",
          description: "",
        },
        {
          name: "Docs",
          url: "https://docs.home.arpa/",
          category: "Developer",
          icon: "",
          description: "",
        },
      ],
    });
    // Templated links cannot be resolved outside Homepage, wherever the
    // placeholder appears.
    expect(result.skipped).toBe(3);
  });

  it("converts Homer services and skips non-HTTP links", async () => {
    const result = await parseConfiguration(homer, "config.yml");
    expect(result.format).toBe("Homer");
    expect(result.data).toEqual({
      apps: [
        {
          name: "Proxmox",
          url: "https://pve.home.arpa:8006/",
          category: "Infrastructure",
          icon: "",
          description: "Hypervisor",
        },
      ],
    });
    expect(result.skipped).toBe(2);
  });

  it("converts Dashy sections and refuses links with credentials", async () => {
    const result = await parseConfiguration(dashy, "conf.yml");
    expect(result.format).toBe("Dashy");
    expect(result.data).toEqual({
      apps: [
        {
          name: "Grafana",
          url: "https://grafana.home.arpa/",
          category: "Monitoring",
          icon: "",
          description: "Dashboards",
        },
      ],
    });
    expect(result.skipped).toBe(1);
  });

  it("keeps JSON backups on their existing path", async () => {
    const result = await parseConfiguration('{"version":1}', "backup.json");
    expect(result).toEqual({ data: { version: 1 }, skipped: 0 });
    await expect(parseConfiguration("{broken", "backup.json")).rejects.toThrow(
      SyntaxError,
    );
  });

  it("rejects unknown, invalid and empty configurations", async () => {
    await expect(parseConfiguration("title: Only", "x.yml")).rejects.toThrow(
      /Homepage, Homer or Dashy/,
    );
    await expect(parseConfiguration("a: [unclosed", "x.yml")).rejects.toThrow(
      /not valid JSON or YAML/,
    );
    expect(() => convertForeignConfig({ sections: [] })).toThrow(
      /no applications/,
    );
  });

  it("bounds alias expansion", async () => {
    const aliases = Array.from({ length: 150 }, () => "  - *a").join("\n");
    await expect(
      parseConfiguration(`base: &a [1]\nsections:\n${aliases}\n`, "x.yml"),
    ).rejects.toThrow(/not valid JSON or YAML/);
  });

  it("stops a large anchor reused many times before it freezes the tab", async () => {
    const items = Array.from(
      { length: 2000 },
      (_, i) => `    - { name: App ${i}, url: "https://app${i}.home.arpa" }`,
    ).join("\n");
    const groups = Array.from(
      { length: 3 },
      (_, i) => `  - name: Group ${i}\n    items: *shared`,
    ).join("\n");
    await expect(
      parseConfiguration(
        `shared: &shared\n${items}\nservices:\n${groups}\n`,
        "config.yml",
      ),
    ).rejects.toThrow(/more than 5000 applications/);
  });

  it("reads YAML flow style even though it starts like JSON", async () => {
    const result = await parseConfiguration(
      "{services: [{name: Media, items: [{name: Plex, url: 'https://plex.home.arpa'}]}]}",
      "config.yml",
    );
    expect(result.format).toBe("Homer");
    expect((result.data as { apps: unknown[] }).apps).toHaveLength(1);
  });

  it("skips an empty Homepage group instead of rejecting the file", async () => {
    const result = await parseConfiguration(
      "- Planned:\n- Media:\n    - Plex:\n        href: https://plex.home.arpa\n",
      "services.yaml",
    );
    expect(result.format).toBe("Homepage");
    expect((result.data as { apps: { name: string }[] }).apps).toEqual([
      expect.objectContaining({ name: "Plex", category: "Media" }),
    ]);
  });

  it("converts another dashboard's JSON and explains unsupported JSON", async () => {
    const homer = await parseConfiguration(
      JSON.stringify({
        services: [
          { name: "Media", items: [{ name: "Plex", url: "https://plex.lan" }] },
        ],
      }),
      "config.json",
    );
    expect(homer.format).toBe("Homer");
    await expect(
      parseConfiguration(
        JSON.stringify({ schemaVersion: 1, apps: [{ name: "Plex" }] }),
        "board.json",
      ),
    ).rejects.toThrow(/format HomeGrid cannot import/);
    // HomeGrid's own simple list still goes to the server unchanged.
    expect(await parseConfiguration('{"apps":[]}', "list.json")).toEqual({
      data: { apps: [] },
      skipped: 0,
    });
  });

  it("clips names, categories and descriptions to the server limits", () => {
    const result = convertForeignConfig({
      sections: [
        {
          name: "é".repeat(60),
          items: [
            {
              title: "ü".repeat(80),
              url: "https://nas.home.arpa",
              description: "x".repeat(600),
            },
            { url: "https://unnamed.home.arpa" },
          ],
        },
      ],
    })!;
    const [app, unnamed] = (result.data as { apps: Record<string, string>[] })
      .apps;
    const bytes = (value: string) => new TextEncoder().encode(value).length;
    expect(bytes(app.name)).toBeLessThanOrEqual(100);
    expect(bytes(app.category)).toBeLessThanOrEqual(80);
    expect(bytes(app.description)).toBe(500);
    expect(unnamed.name).toBe("unnamed.home.arpa");
  });
});

it("previews a Homer configuration through the existing import", async () => {
  const fetch = vi.fn(
    async (_url: string, _init?: RequestInit) =>
      new Response(JSON.stringify({ apps: 1, categories: 2, duplicates: 0 })),
  );
  vi.stubGlobal("fetch", fetch);
  render(
    <SettingsPanel
      settings={defaults}
      onSave={async () => {}}
      onClose={() => {}}
    />,
  );
  await userEvent.click(screen.getByRole("tab", { name: "Backup" }));
  const file = new File([homer], "config.yml", { type: "" });
  Object.defineProperty(file, "text", { value: async () => homer });
  await userEvent.upload(screen.getByLabelText("Import configuration"), file);
  await screen.findByRole("button", { name: "Apply import" });
  expect(
    screen.getByText(
      /Homer configuration · 2 entries without an HTTP or HTTPS link skipped/,
    ),
  ).toBeInTheDocument();
  const [url, init] = fetch.mock.calls[0];
  expect(url).toContain("/import/preview");
  const body = JSON.parse(String(init?.body)) as {
    apps: { name: string; icon: string }[];
  };
  expect(body.apps).toHaveLength(1);
  expect(body.apps[0].name).toBe("Proxmox");
  // Proxmox is a bundled logo, so the import recognizes it.
  expect(body.apps[0].icon).toMatch(/^service:/);
});

it("uses the singular for one skipped entry", async () => {
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response(JSON.stringify({ apps: 1, categories: 2, duplicates: 0 })),
  );
  render(
    <SettingsPanel
      settings={defaults}
      onSave={async () => {}}
      onClose={() => {}}
    />,
  );
  await userEvent.click(screen.getByRole("tab", { name: "Backup" }));
  const file = new File([dashy], "conf.yml", { type: "" });
  Object.defineProperty(file, "text", { value: async () => dashy });
  await userEvent.upload(screen.getByLabelText("Import configuration"), file);
  expect(
    await screen.findByText(
      /Dashy configuration · 1 entry without an HTTP or HTTPS link skipped/,
    ),
  ).toBeInTheDocument();
});

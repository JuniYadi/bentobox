import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { act } from "react";
import type { createRoot as CreateRoot } from "react-dom/client";
import type { CatalogSnapshot } from "./api";

GlobalRegistrator.register();
let createRoot: typeof CreateRoot;
let McpSection: typeof import("./McpSection").McpSection;
let DataRetentionSection: typeof import("./DataRetentionSection").DataRetentionSection;

beforeAll(async () => {
  ({ createRoot } = await import("react-dom/client"));
  ({ McpSection } = await import("./McpSection"));
  ({ DataRetentionSection } = await import("./DataRetentionSection"));
});

afterAll(() => GlobalRegistrator.unregister());

const sampleCatalog: CatalogSnapshot = {
  source_url: "https://registry.modelcontextprotocol.io",
  total_matching: 1,
  limit: 25,
  offset: 0,
  recommended: [
    {
      id: "recommended:filesystem",
      name: "Filesystem",
      description: "Secure file operations.",
      version: "2025.3.28",
      integrity: "sha512-rec",
      package_registry: "npm",
      package_identifier: "@modelcontextprotocol/server-filesystem",
      transport: "stdio",
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-filesystem@2025.3.28", "."],
      declared_env: [],
    },
  ],
  registry: [
    {
      id: "registry:io.github.example/srv@1.0.0",
      name: "io.github.example/srv",
      description: "Example registry server",
      version: "1.0.0",
      package_registry: "npm",
      package_identifier: "@example/srv",
      transport: "stdio",
      command: "npx",
      args: ["-y", "@example/srv@1.0.0"],
      url: "",
      declared_env: ["API_TOKEN"],
      is_verified_namespace: true,
      is_deprecated: false,
      integrity: "sha512-abc",
      synced_at: "2026-12-13T00:00:00Z",
    },
  ],
  meta: {
    last_synced_at: "2026-12-13T00:00:00Z",
    last_error: "registry returned HTTP 503",
    total_count: 1,
  },
};

describe("[ADR-0085] McpSection", () => {
  test("renders recommended above registry and surfaces sync error while keeping cache", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <McpSection
          loadCatalog={async () => sampleCatalog}
          loadInstalled={async () => []}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Filesystem");
    expect(container.textContent).toContain("io.github.example/srv");
    expect(container.textContent).toContain("registry returned HTTP 503");
    expect(container.textContent).toContain("Last synced:");
    act(() => root.unmount());
    container.remove();
  });
});

describe("[ADR-0085.D7] DataRetentionSection", () => {
  test("shows corruption banner and audit rows", async () => {
    const container = document.createElement("div");
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => {
      root.render(
        <DataRetentionSection
          loadStats={async () => ({
            row_count: 1,
            db_size_bytes: 4096,
            db_path: "/tmp/audit.sqlite",
            was_reset_from_corruption: true,
          })}
          queryAudit={async () => [
            {
              id: 1,
              created_at: "2026-12-13T00:00:00Z",
              session_id: 42,
              project_id: 7,
              harness: "claude",
              server_name: "Filesystem",
              tool_name: null,
              event: "attached",
              version_or_hash: "2025.3.28",
            },
          ]}
          getSetting={async () => "90"}
        />,
      );
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(container.textContent).toContain("Filesystem");
    expect(container.textContent).toContain("corrupt and has been reset");
    act(() => root.unmount());
    container.remove();
  });
});

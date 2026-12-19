import { openUrl } from "@tauri-apps/plugin-opener";
import { ExternalLink } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Markdown } from "../../components/markdown/Markdown";
import { Button } from "../../components/ui/button";
import { compareUrl, extractChangelogBetween, fetchChangelog, FULL_CHANGELOG_URL } from "./changelog";

type NotesTab = "changes" | "full";
type LoadState =
  | { status: "loading" }
  | { status: "loaded"; markdown: string }
  | { status: "error" };

/**
 * Displays release notes for the update range (currentVersion → version) with a toggle
 * to inspect the full CHANGELOG.md and external links to GitHub.
 * @adr ADR-0013.D6
 */
export function UpdateNotes({ currentVersion, version, body, className = "" }: {
  currentVersion: string;
  version: string;
  body?: string;
  className?: string;
}) {
  const [tab, setTab] = useState<NotesTab>("changes");
  const [changelog, setChangelog] = useState<LoadState>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    setChangelog({ status: "loading" });
    fetchChangelog(version, controller.signal)
      .then((markdown) => {
        if (!controller.signal.aborted) setChangelog({ status: "loaded", markdown });
      })
      .catch(() => {
        if (!controller.signal.aborted) setChangelog({ status: "error" });
      });
    return () => { controller.abort(); };
  }, [version]);

  const range = useMemo(() => {
    if (changelog.status !== "loaded") return null;
    return extractChangelogBetween(changelog.markdown, currentVersion, version);
  }, [changelog, currentVersion, version]);

  const changesMarkdown = range?.markdown ?? body ?? "";
  const showingRange = range !== null && range.versions.length > 1;
  const openExternal = (url: string) => { void openUrl(url).catch(() => {}); };

  return (
    <div className={`flex min-h-0 flex-1 flex-col gap-2 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div role="tablist" aria-label="Release notes view" className="inline-flex rounded-md border bg-muted/40 p-0.5">
          <Button
            type="button"
            role="tab"
            aria-selected={tab === "changes"}
            variant={tab === "changes" ? "secondary" : "ghost"}
            size="xs"
            onClick={() => setTab("changes")}
          >
            {showingRange ? `What's new (${range.versions.length})` : "What's new"}
          </Button>
          <Button
            type="button"
            role="tab"
            aria-selected={tab === "full"}
            variant={tab === "full" ? "secondary" : "ghost"}
            size="xs"
            onClick={() => setTab("full")}
          >
            Full changelog
          </Button>
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => openExternal(compareUrl(currentVersion, version))}
          >
            Compare v{currentVersion}…v{version}
            <ExternalLink className="ml-1 size-3" />
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            onClick={() => openExternal(FULL_CHANGELOG_URL)}
          >
            CHANGELOG.md
            <ExternalLink className="ml-1 size-3" />
          </Button>
        </div>
      </div>

      {tab === "changes" && (
        <>
          {showingRange && (
            <p className="text-xs text-muted-foreground">
              Showing changes across {range.versions.length} versions between v{currentVersion} and v{version}.
            </p>
          )}
          {changelog.status === "loading" && !body && (
            <p className="text-xs text-muted-foreground">Loading release notes…</p>
          )}
          {changesMarkdown ? (
            <div className="min-h-0 flex-1 overflow-y-auto rounded-md border bg-muted/30 p-3 text-sm text-foreground">
              <Markdown source={changesMarkdown} />
            </div>
          ) : (
            changelog.status !== "loading" && (
              <p className="text-sm text-muted-foreground">No release notes were provided for this update.</p>
            )
          )}
        </>
      )}

      {tab === "full" && (
        <div className="min-h-0 flex-1 overflow-y-auto rounded-md border bg-muted/30 p-3 text-sm text-foreground">
          {changelog.status === "loading" && <p className="text-muted-foreground">Loading full changelog…</p>}
          {changelog.status === "loaded" && <Markdown source={changelog.markdown} />}
          {changelog.status === "error" && (
            <div className="space-y-2 text-muted-foreground">
              <p>Could not load CHANGELOG.md right now.</p>
              <Button type="button" variant="outline" size="xs" onClick={() => openExternal(FULL_CHANGELOG_URL)}>
                Open CHANGELOG.md on GitHub
                <ExternalLink className="ml-1 size-3" />
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

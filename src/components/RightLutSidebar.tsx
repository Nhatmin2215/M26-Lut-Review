import React, { useEffect, useMemo, useRef, useState } from "react";
import { Camera, FolderSearch, Search, Sparkles, Star, X } from "lucide-react";
import { CreativeLutLayer, FileItem } from "../types";
import { getBaseName } from "../utils/cubeParser";
import { getFolderShortName } from "../utils/timeFormat";

interface RightLutSidebarProps {
  colorLutFolder: string | null;
  colorLuts: FileItem[];
  creativeLayers: CreativeLutLayer[];
  activeLayerIndex: number;
  thumbnails: Record<string, string>;
  lutSizes: Record<string, number>;
  isGeneratingThumbs: boolean;
  thumbEpoch: number;
  favoriteLutPaths: Set<string>;
  onPickColorLutFolder: () => void;
  onSelectCreativeLut: (item: FileItem | null) => void;
  onToggleFavoriteLut: (path: string) => void;
  onRefreshThumbnails: () => void;
  onRequestThumbnails: (items: FileItem[]) => void;
  onOpenLutContextMenu: (e: React.MouseEvent, item: FileItem) => void;
}

export const RightLutSidebar: React.FC<RightLutSidebarProps> = ({
  colorLutFolder,
  colorLuts,
  creativeLayers,
  activeLayerIndex,
  thumbnails,
  lutSizes,
  isGeneratingThumbs,
  thumbEpoch,
  favoriteLutPaths,
  onPickColorLutFolder,
  onSelectCreativeLut,
  onToggleFavoriteLut,
  onRefreshThumbnails,
  onRequestThumbnails,
  onOpenLutContextMenu,
}) => {
  const activeLayer = creativeLayers[activeLayerIndex] ?? creativeLayers[0];
  const activeCreativeLutPath = activeLayer?.lutItem?.path ?? null;

  const lutLayerBadges = useMemo(() => {
    const map = new Map<string, string[]>();
    creativeLayers.forEach((layer, idx) => {
      const p = layer.lutItem?.path;
      if (!p) return;
      const list = map.get(p) ?? [];
      list.push(`L${idx + 1}`);
      map.set(p, list);
    });
    return map;
  }, [creativeLayers]);
  const [filterQuery, setFilterQuery] = useState("");
  const [showFavoritesOnly, setShowFavoritesOnly] = useState(false);
  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const itemNodesRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const visiblePathsRef = useRef<Set<string>>(new Set());

  const favoriteCount = useMemo(
    () => colorLuts.reduce((count, item) => count + (favoriteLutPaths.has(item.path) ? 1 : 0), 0),
    [colorLuts, favoriteLutPaths]
  );

  const filteredLuts = useMemo(() => {
    const q = filterQuery.trim().toLowerCase();
    return colorLuts.filter((item) => {
      if (showFavoritesOnly && !favoriteLutPaths.has(item.path)) {
        return false;
      }
      if (q && !item.relativeLabel.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [colorLuts, filterQuery, showFavoritesOnly, favoriteLutPaths]);

  const lutMapRef = useRef<Map<string, FileItem>>(new Map());
  lutMapRef.current = useMemo(() => {
    const map = new Map<string, FileItem>();
    for (const item of filteredLuts) {
      map.set(item.path, item);
    }
    return map;
  }, [filteredLuts]);

  const thumbnailsRef = useRef(thumbnails);
  thumbnailsRef.current = thumbnails;

  const onRequestThumbnailsRef = useRef(onRequestThumbnails);
  onRequestThumbnailsRef.current = onRequestThumbnails;

  // Observe visible LUT cards and lazily request thumbnails only for items in viewport
  useEffect(() => {
    const root = scrollContainerRef.current;
    if (!root || filteredLuts.length === 0) {
      visiblePathsRef.current.clear();
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        const newlyMissing: FileItem[] = [];
        for (const entry of entries) {
          const path = (entry.target as HTMLElement).dataset.lutPath;
          if (!path) continue;
          if (entry.isIntersecting) {
            visiblePathsRef.current.add(path);
            if (!thumbnailsRef.current[path]) {
              const item = lutMapRef.current.get(path);
              if (item) newlyMissing.push(item);
            }
          } else {
            visiblePathsRef.current.delete(path);
          }
        }
        if (newlyMissing.length > 0) {
          onRequestThumbnailsRef.current(newlyMissing);
        }
      },
      {
        root,
        rootMargin: "120px 0px",
        threshold: 0.01,
      }
    );

    visiblePathsRef.current.clear();
    for (const item of filteredLuts) {
      const node = itemNodesRef.current.get(item.path);
      if (node) {
        observer.observe(node);
      }
    }

    return () => observer.disconnect();
  }, [filteredLuts]);

  // Re-request thumbnails for currently visible cards when Grab Frame / Video / DeLog resets epoch
  useEffect(() => {
    if (visiblePathsRef.current.size === 0) return;
    const missingVisible: FileItem[] = [];
    for (const path of visiblePathsRef.current) {
      if (!thumbnailsRef.current[path]) {
        const item = lutMapRef.current.get(path);
        if (item) missingVisible.push(item);
      }
    }
    if (missingVisible.length > 0) {
      onRequestThumbnailsRef.current(missingVisible);
    }
  }, [thumbEpoch]);

  return (
    <aside className="flex h-full w-72 shrink-0 flex-col border-l border-[#242832] bg-[#14161b]">
      {/* Header: Unified Color LUT Folder + Gallery */}
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-[#242832] bg-[#181b22] px-3">
        <div className="flex items-center gap-1.5">
          <Sparkles className="h-3.5 w-3.5 text-orange-400" />
          <span className="text-[11px] font-semibold uppercase tracking-wider text-[#9ca3b5]">
            Color LUT Gallery
          </span>
          <span className="rounded bg-orange-500/15 px-1.5 py-0.2 text-[10px] font-medium text-orange-300">
            {colorLuts.length}
          </span>
        </div>
        <button
          type="button"
          onClick={onRefreshThumbnails}
          disabled={colorLuts.length === 0}
          title="Capture current video frame and refresh all live LUT thumbnails"
          className="flex items-center gap-1 rounded border border-[#2f3543] bg-[#212530] px-1.5 py-0.5 text-[10px] font-medium text-[#cbd0dd] transition-colors hover:border-orange-500/50 hover:text-white disabled:opacity-40"
        >
          <Camera className="h-3 w-3 text-orange-400" />
          <span>{isGeneratingThumbs ? "Updating..." : "Grab Frame"}</span>
        </button>
      </div>

      {/* Merged Folder Picker + Active Target Layer Indicator */}
      <div className="flex items-center justify-between gap-2 border-b border-[#222630] bg-[#171a21] px-2.5 py-1.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="rounded bg-orange-500/20 px-1 py-0.2 font-mono text-[9px] font-bold text-orange-300">
              Target: L{activeLayerIndex + 1}
            </span>
            <p
              className="truncate text-[10px] text-[#8d95a8]"
              title={colorLutFolder ?? "No Color LUT folder selected"}
            >
              {getFolderShortName(colorLutFolder)}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {activeCreativeLutPath && (
            <button
              type="button"
              onClick={() => onSelectCreativeLut(null)}
              title={`Clear LUT from Layer ${activeLayerIndex + 1}`}
              className="rounded border border-[#2f3543] bg-[#20242e] p-1 text-[#9ca3b5] hover:border-orange-500/50 hover:text-orange-300"
            >
              <X className="h-3 w-3" />
            </button>
          )}
          <button
            type="button"
            onClick={onPickColorLutFolder}
            title="Select Creative Color LUT Folder (.cube)"
            className="flex items-center gap-1 rounded border border-[#2f3543] bg-[#20242e] px-2 py-0.5 text-[11px] font-medium text-[#d1d5df] transition-colors hover:border-orange-500/60 hover:bg-[#272c38] hover:text-white"
          >
            <FolderSearch className="h-3 w-3 text-orange-400" />
            <span>Browse</span>
          </button>
        </div>
      </div>

      {/* Filter Bar + Favorites Toggle */}
      <div className="border-b border-[#222630] bg-[#161920] px-2.5 py-1.5">
        <div className="flex items-center gap-1.5">
          <div className="relative flex min-w-0 flex-1 items-center">
            <Search className="pointer-events-none absolute left-2 h-3 w-3 text-[#6c7386]" />
            <input
              type="text"
              value={filterQuery}
              onChange={(e) => setFilterQuery(e.target.value)}
              placeholder="Filter Color LUTs..."
              className="w-full rounded border border-[#2a2f3c] bg-[#101217] py-1 pl-6 pr-6 text-xs text-[#e2e4e9] placeholder-[#5e6577] focus:border-orange-500/60 focus:outline-none"
            />
            {filterQuery && (
              <button
                type="button"
                onClick={() => setFilterQuery("")}
                className="absolute right-1.5 text-[#6c7386] hover:text-white"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setShowFavoritesOnly((prev) => !prev)}
            title={
              showFavoritesOnly
                ? "Showing Favorites only — Click to show all Color LUTs"
                : "Filter: Show Favorite LUTs only"
            }
            className={`flex shrink-0 items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium transition-colors ${
              showFavoritesOnly
                ? "border-amber-400/70 bg-amber-500/20 text-amber-200"
                : "border-[#2a2f3c] bg-[#1b1f28] text-[#9ca3b5] hover:border-amber-500/40 hover:text-amber-200"
            }`}
          >
            <Star
              className={`h-3 w-3 ${
                showFavoritesOnly ? "fill-amber-400 text-amber-400" : "text-amber-400/80"
              }`}
            />
            <span className="font-mono text-[10px]">{favoriteCount}</span>
          </button>
        </div>
      </div>

      {/* Scrollable Vertical Live-Thumbnail LUT List */}
      <div ref={scrollContainerRef} className="min-h-0 flex-1 overflow-y-auto p-2">
        {colorLuts.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center px-4 text-center">
            <p className="text-xs font-medium text-[#8b92a5]">No Color LUTs Loaded</p>
            <p className="mt-1 text-[11px] leading-relaxed text-[#5e6577]">
              Click <strong>Browse</strong> above to pick a <strong>.cube</strong> folder and
              preview live WebGL2 color grades here.
            </p>
          </div>
        ) : filteredLuts.length === 0 ? (
          <div className="py-8 text-center text-xs text-[#697082]">
            {showFavoritesOnly && !filterQuery.trim()
              ? "No favorite LUTs yet. Click ★ on any LUT to star it."
              : `No LUTs match "${filterQuery}"`}
          </div>
        ) : (
          <div className="space-y-1.5">
            {filteredLuts.map((item) => {
              const isSelected = activeCreativeLutPath === item.path;
              const badges = lutLayerBadges.get(item.path) ?? [];
              const isUsedInAnyLayer = badges.length > 0;
              const isFavorite = favoriteLutPaths.has(item.path);
              const thumbSrc = thumbnails[item.path];
              const size = lutSizes[item.path];
              const cleanName = getBaseName(item.name);

              return (
                <div
                  key={item.path}
                  ref={(el) => {
                    if (el) {
                      itemNodesRef.current.set(item.path, el);
                    } else {
                      itemNodesRef.current.delete(item.path);
                    }
                  }}
                  data-lut-path={item.path}
                  role="button"
                  tabIndex={0}
                  onClick={() => onSelectCreativeLut(isSelected ? null : item)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onSelectCreativeLut(isSelected ? null : item);
                    }
                  }}
                  onContextMenu={(e) => onOpenLutContextMenu(e, item)}
                  title={`Left-click: Apply to Layer ${activeLayerIndex + 1} · Right-click: Reveal in Folder`}
                  className={`group flex cursor-pointer items-center gap-2.5 rounded-md border p-1.5 transition-all ${
                    isSelected
                      ? "border-orange-500/80 bg-orange-500/15 shadow-sm shadow-orange-950/50"
                      : isUsedInAnyLayer
                      ? "border-orange-500/35 bg-orange-500/5 hover:border-orange-500/60 hover:bg-[#1e222b]"
                      : "border-[#232732] bg-[#181b22] hover:border-[#373d4e] hover:bg-[#1e222b]"
                  }`}
                >
                  {/* Live 16:9 WebGL2 Thumbnail */}
                  <div className="relative h-[46px] w-[82px] shrink-0 overflow-hidden rounded bg-[#0b0d11] ring-1 ring-black/60">
                    {thumbSrc ? (
                      <img
                        src={thumbSrc}
                        alt={cleanName}
                        className="h-full w-full object-cover"
                        draggable={false}
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center text-[9px] text-[#5c6375]">
                        3D LUT
                      </div>
                    )}
                    {isUsedInAnyLayer && (
                      <span className="absolute bottom-0.5 right-0.5 rounded bg-orange-500 px-1 text-[8px] font-bold uppercase text-black">
                        {badges.join("+")}
                      </span>
                    )}
                  </div>

                  {/* LUT Title & Metadata */}
                  <div className="min-w-0 flex-1">
                    <div
                      className={`truncate text-xs font-medium ${
                        isSelected ? "text-orange-200" : "text-[#dce0ea] group-hover:text-white"
                      }`}
                    >
                      {cleanName}
                    </div>
                    <div className="mt-0.5 flex items-center gap-1.5 text-[10px] text-[#757d90]">
                      <span className="rounded bg-[#222632] px-1 py-0.2 font-mono">
                        {size ? `${size}³` : ".cube"}
                      </span>
                      {item.relativeLabel !== item.name && (
                        <span className="truncate" title={item.relativeLabel}>
                          {item.relativeLabel.replace(/\/[^/]+$/, "")}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Favorite Star Toggle */}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onToggleFavoriteLut(item.path);
                    }}
                    onKeyDown={(e) => e.stopPropagation()}
                    title={isFavorite ? "Remove from Favorites" : "Add to Favorites"}
                    className={`shrink-0 rounded p-1 transition-colors ${
                      isFavorite
                        ? "text-amber-400 hover:bg-amber-500/15"
                        : "text-[#586074] opacity-70 hover:bg-[#262b37] hover:text-amber-300 group-hover:opacity-100"
                    }`}
                  >
                    <Star className={`h-3.5 w-3.5 ${isFavorite ? "fill-amber-400" : ""}`} />
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
};

import React, { useEffect, useRef } from "react";
import { FolderOpen } from "lucide-react";
import { ContextMenuState } from "../types";

interface LutContextMenuProps {
  menu: ContextMenuState;
  onClose: () => void;
  onRevealInFolder: (filePath: string) => void;
}

export const LutContextMenu: React.FC<LutContextMenuProps> = ({
  menu,
  onClose,
  onRevealInFolder,
}) => {
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menu.visible) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };

    window.addEventListener("mousedown", handlePointerDown);
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", onClose);
    return () => {
      window.removeEventListener("mousedown", handlePointerDown);
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", onClose);
    };
  }, [menu.visible, onClose]);

  if (!menu.visible || !menu.lut) return null;

  // Keep menu inside window bounds
  const menuWidth = 200;
  const menuHeight = 72;
  const clampedX = Math.min(menu.x, window.innerWidth - menuWidth - 8);
  const clampedY = Math.min(menu.y, window.innerHeight - menuHeight - 8);

  return (
    <div
      ref={menuRef}
      style={{ left: Math.max(8, clampedX), top: Math.max(8, clampedY) }}
      className="fixed z-50 w-48 rounded-md border border-[#343946] bg-[#1a1d24] py-1 shadow-2xl shadow-black/80"
      onContextMenu={(e) => e.preventDefault()}
    >
      <div className="truncate border-b border-[#272b35] px-3 py-1 text-[11px] font-medium text-[#8b92a5]">
        {menu.lut.name}
      </div>
      <button
        type="button"
        onClick={() => {
          onRevealInFolder(menu.lut!.path);
          onClose();
        }}
        className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs text-[#e5e7eb] transition-colors hover:bg-[#2a2f3b] hover:text-white"
      >
        <FolderOpen className="h-3.5 w-3.5 text-orange-400" />
        <span>Reveal in Folder</span>
      </button>
    </div>
  );
};

export function formatSeconds(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00.0";
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  const wholeSecs = Math.floor(rem);
  const tenths = Math.floor((rem - wholeSecs + 1e-4) * 10);
  const mm = String(mins).padStart(2, "0");
  const ss = String(wholeSecs).padStart(2, "0");
  return `${mm}:${ss}.${Math.min(9, Math.max(0, tenths))}`;
}

export function getFolderShortName(folderPath: string | null): string {
  if (!folderPath) return "No folder selected";
  const parts = folderPath.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
  return parts[parts.length - 1] || folderPath;
}

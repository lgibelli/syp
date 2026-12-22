export function downloadText(
  fileName: string,
  text: string,
  mime = 'application/octet-stream',
): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function readFileAsText(file: File): Promise<string> {
  return file.text();
}

export function slug(name: string): string {
  return (
    name
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^\w\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .slice(0, 60) || 'playlists'
  );
}

export function exportFileName(base: string, ext: 'syp.json' | 'csv', date = new Date()): string {
  const d = date.toISOString().slice(0, 10);
  return `${slug(base)}-${d}.${ext}`;
}

/** Remove Windows verbatim syntax for display only. Native paths stay unchanged. */
export function displayWallpaperFolder(path: string): string {
 const prefix = '\\\\?\\';
 if (!path.startsWith(prefix)) return path;
 const rest = path.slice(prefix.length);
 if (/^[A-Za-z]:\\/.test(rest)) return rest;
 if (/^UNC\\[^\\]+\\[^\\]+/i.test(rest)) return '\\\\' + rest.slice(4);
 return path;
}

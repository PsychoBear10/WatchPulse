import * as fsSync from 'node:fs';
import * as path from 'node:path';

/**
 * Resolves symlinks for an existing path (or its existing parent directory),
 * falling back to lexical resolution when targets have not been created yet.
 */
export function resolveRealOrParentPath(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  try {
    return fsSync.realpathSync(resolved);
  } catch {
    try {
      return path.join(fsSync.realpathSync(path.dirname(resolved)), path.basename(resolved));
    } catch {
      return resolved;
    }
  }
}

/**
 * Verifies that `candidatePath` lies strictly inside `rootDir`, allowing valid
 * dotted names like `..folder` while blocking traversal (`..`) and symlinks escaping `rootDir`.
 */
export function isPathInsideRoot(candidatePath: string, rootDir: string): boolean {
  const resolvedRoot = resolveRealOrParentPath(rootDir);
  const resolvedChild = resolveRealOrParentPath(candidatePath);
  const rel = path.relative(resolvedRoot, resolvedChild);
  return Boolean(
    rel &&
      rel !== '..' &&
      !rel.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(rel)
  );
}

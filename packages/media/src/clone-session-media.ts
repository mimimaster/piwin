/**
 * SF-01: Clone media attachments from a source session into a target session vault.
 *
 * Copies referenced media files from `~/.piwin/media/<source-session-id>/` into
 * `~/.piwin/media/<target-session-id>/`, rewrites attachment paths in the
 * target transcript, and generates new attachment IDs.
 *
 * This ensures derived sessions (Duplicate/Fork) own their media independently
 * and survive source session deletion.
 */
import { randomUUID } from 'node:crypto';
import { link, mkdir, readFile, writeFile } from 'node:fs/promises';
import { basename, resolve } from 'node:path';
import type { SessionTranscriptDocument } from '@piwin/contracts';
import { assertInsideMediaRoot, assertRealPathInsideMediaRoot } from './media-service.js';

function resolveTargetSessionMediaDir(mediaRoot: string, targetSessionId: string): string {
  if (
    !targetSessionId ||
    targetSessionId === '.' ||
    targetSessionId === '..' ||
    targetSessionId.includes('/') ||
    targetSessionId.includes('\\') ||
    targetSessionId.includes('\0')
  ) {
    throw new Error(`Invalid targetSessionId for media clone: ${targetSessionId}`);
  }
  const resolvedRoot = resolve(mediaRoot);
  const targetDir = assertInsideMediaRoot(resolvedRoot, resolve(resolvedRoot, targetSessionId));
  if (targetDir === resolvedRoot) {
    throw new Error('Target media directory cannot equal mediaRoot');
  }
  return targetDir;
}

export type CloneSessionMediaOptions = {
  /** Root media directory (~/.piwin/media/). */
  mediaRoot: string;
  /** Target session ID for the cloned media. */
  targetSessionId: string;
};

export type CloneSessionMediaResult = {
  /** Number of media files cloned. */
  clonedCount: number;
  /** Map from old attachment path → new attachment path. */
  pathMap: Map<string, string>;
};

/**
 * Clone all media attachments referenced in a transcript into the target
 * session's media vault. Mutates the transcript in-place to rewrite paths.
 *
 * Uses hard links when possible (same filesystem), falls back to byte copy.
 */
export async function cloneSessionMedia(
  transcript: SessionTranscriptDocument,
  options: CloneSessionMediaOptions,
): Promise<CloneSessionMediaResult> {
  const { mediaRoot, targetSessionId } = options;
  const targetSessionDir = resolveTargetSessionMediaDir(mediaRoot, targetSessionId);
  const pathMap = new Map<string, string>();
  const clonedBySource = new Map<string, { id: string; path: string }>();
  let clonedCount = 0;

  // Collect all unique media attachment paths from the transcript.
  const mediaPaths: string[] = [];
  const seenSourcePaths = new Set<string>();
  for (const message of transcript.messages) {
    if (!message.attachments) continue;
    for (const attachment of message.attachments) {
      if (attachment.kind === 'media' && !seenSourcePaths.has(attachment.path)) {
        seenSourcePaths.add(attachment.path);
        mediaPaths.push(attachment.path);
      }
    }
  }

  if (mediaPaths.length === 0) {
    return { clonedCount: 0, pathMap };
  }

  // Ensure target session directory exists.
  await mkdir(targetSessionDir, { recursive: true });

  for (const sourcePath of mediaPaths) {
    // Validate real source path is inside media root (prevents symlink escape).
    let safeSourcePath: string;
    try {
      safeSourcePath = await assertRealPathInsideMediaRoot(mediaRoot, sourcePath);
    } catch {
      continue;
    }

    const fileName = basename(safeSourcePath);
    const newId = randomUUID();
    const extension = fileName.includes('.') ? fileName.slice(fileName.lastIndexOf('.')) : '';
    const targetFileName = `${newId}${extension}`;
    const targetPath = resolve(targetSessionDir, targetFileName);

    // Validate target path is inside media root.
    assertInsideMediaRoot(mediaRoot, targetPath);

    try {
      // Try hard link first (fast, same filesystem).
      try {
        await link(safeSourcePath, targetPath);
      } catch {
        // Fall back to byte copy.
        const bytes = await readFile(safeSourcePath);
        await writeFile(targetPath, bytes);
      }
      pathMap.set(sourcePath, targetPath);
      clonedBySource.set(sourcePath, { id: newId, path: targetPath });
      clonedCount++;
    } catch {
      // If a single file fails, continue with others.
      // The host transaction will check the result and decide whether to abort.
    }
  }

  // Rewrite attachment paths and IDs in the transcript.
  for (const message of transcript.messages) {
    if (!message.attachments) continue;
    message.attachments = message.attachments.map((attachment) => {
      if (attachment.kind !== 'media') return attachment;
      const cloned = clonedBySource.get(attachment.path);
      if (!cloned) return attachment;
      return {
        ...attachment,
        id: cloned.id,
        path: cloned.path,
      };
    });
  }

  return { clonedCount, pathMap };
}

/**
 * Best-effort cleanup of a failed media clone. Removes the target session
 * media directory if it was created during the clone attempt.
 */
export async function cleanupFailedMediaClone(
  mediaRoot: string,
  targetSessionId: string,
): Promise<void> {
  try {
    const targetDir = resolveTargetSessionMediaDir(mediaRoot, targetSessionId);
    const { rm } = await import('node:fs/promises');
    await rm(targetDir, { recursive: true, force: true });
  } catch {
    // Non-fatal: invalid targetSessionId or best-effort cleanup.
  }
}

import { describe, expect, it } from 'vitest';
import {
  extractDroppedFilePath,
  parseDroppedFileUriList,
  toWorkspaceRelativePath,
} from './composer-drop-paths.js';

describe('composer-drop-paths', () => {
  it('parses local file:// URIs and ignores comments or remote hosts', () => {
    const uriList = [
      '# Finder drop',
      'file:///Users/alice/work/repo/docs/spec%20v2.docx',
      'file://localhost/Users/alice/work/repo/bundle.zip',
      'file://remote-host/share/ignored.zip',
      'https://example.com/ignored.zip',
    ].join('\r\n');
    expect(parseDroppedFileUriList(uriList)).toEqual([
      '/Users/alice/work/repo/docs/spec v2.docx',
      '/Users/alice/work/repo/bundle.zip',
    ]);
  });

  it('normalizes Windows file:///C:/ URIs', () => {
    expect(parseDroppedFileUriList('file:///C:/Users/alice/project/archive.zip')).toEqual([
      'C:/Users/alice/project/archive.zip',
    ]);
  });

  it('extracts file.path directly when present and falls back to matching uri-list entry', () => {
    const withPath = new File(['zip'], 'archive.zip', { type: 'application/zip' });
    Object.defineProperty(withPath, 'path', { value: '/repo/archive.zip' });
    expect(extractDroppedFilePath(withPath, ['/other/archive.zip'])).toBe('/repo/archive.zip');

    const withoutPath = new File(['doc'], 'spec v2.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
    expect(
      extractDroppedFilePath(withoutPath, ['/Users/alice/work/repo/docs/spec v2.docx']),
    ).toBe('/Users/alice/work/repo/docs/spec v2.docx');
    expect(extractDroppedFilePath(withoutPath, [])).toBeNull();
  });

  it('computes workspace-relative paths only for files strictly inside the project root', () => {
    expect(
      toWorkspaceRelativePath('/Users/alice/repo/docs/spec.doc', '/Users/alice/repo'),
    ).toBe('docs/spec.doc');
    expect(
      toWorkspaceRelativePath('/Users/alice/repo/docs/spec.doc', '/Users/alice/repo/'),
    ).toBe('docs/spec.doc');
    expect(
      toWorkspaceRelativePath('/Users/alice/repo-other/spec.doc', '/Users/alice/repo'),
    ).toBeNull();
    expect(
      toWorkspaceRelativePath('/Users/alice/Downloads/bundle.zip', '/Users/alice/repo'),
    ).toBeNull();
    expect(toWorkspaceRelativePath('/Users/alice/repo/spec.doc', null)).toBeNull();
  });
});

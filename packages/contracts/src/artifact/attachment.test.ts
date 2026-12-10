import { describe, expect, it } from 'vitest';
import {
  ATTACHMENT_FILE_ACCEPT,
  attachmentContentKindForFile,
  inferAttachmentMimeType,
  isSupportedAttachmentMimeType,
} from './attachment.js';

describe('attachment classification', () => {
  it('recognizes common source files from their extension', () => {
    expect(inferAttachmentMimeType('src/main.ts')).toBe('application/typescript');
    expect(attachmentContentKindForFile('config.yaml')).toBe('text');
    expect(attachmentContentKindForFile('report.pdf')).toBe('document');
  });

  it('uses magic bytes when browser MIME metadata is empty', () => {
    expect(
      inferAttachmentMimeType('clipboard.bin', '', new Uint8Array([0x47, 0x49, 0x46, 0x38, 0x39])),
    ).toBe('image/gif');
    expect(
      inferAttachmentMimeType('download.bin', '', new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])),
    ).toBe('application/pdf');
  });

  it('accepts text wildcards and exposes the picker allowlist', () => {
    expect(isSupportedAttachmentMimeType('text/x-python')).toBe(true);
    expect(isSupportedAttachmentMimeType('application/x-executable')).toBe(false);
    expect(ATTACHMENT_FILE_ACCEPT).toContain('.ts');
    expect(ATTACHMENT_FILE_ACCEPT).toContain('application/pdf');
    expect(ATTACHMENT_FILE_ACCEPT).toContain('image/heic');
    expect(ATTACHMENT_FILE_ACCEPT).toContain('.heic');
  });

  it('recognizes iOS HEIC/HEIF images by extension, MIME, and ftyp magic bytes', () => {
    expect(inferAttachmentMimeType('IMG_0001.HEIC')).toBe('image/heic');
    expect(inferAttachmentMimeType('IMG_0002.heif')).toBe('image/heif');
    expect(attachmentContentKindForFile('photo.heic', 'image/heic')).toBe('image');
    expect(isSupportedAttachmentMimeType('image/heic')).toBe(true);
    expect(isSupportedAttachmentMimeType('image/heif')).toBe(true);

    const heicHeader = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x68, 0x65, 0x69, 0x63,
    ]);
    const heifHeader = new Uint8Array([
      0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x69, 0x66, 0x31,
    ]);
    expect(inferAttachmentMimeType('clipboard.bin', '', heicHeader)).toBe('image/heic');
    expect(inferAttachmentMimeType('clipboard.bin', '', heifHeader)).toBe('image/heif');
  });

  it('recognizes Office documents, archives, audio/video, and data files', () => {
    expect(inferAttachmentMimeType('spec.doc', 'application/msword')).toBe('application/msword');
    expect(inferAttachmentMimeType('spec.docx')).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(inferAttachmentMimeType('budget.xlsx')).toBe(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(inferAttachmentMimeType('deck.pptx')).toBe(
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    );
    expect(inferAttachmentMimeType('bundle.zip', 'application/zip')).toBe('application/zip');
    expect(inferAttachmentMimeType('backup.tar')).toBe('application/x-tar');
    expect(inferAttachmentMimeType('logs.gz')).toBe('application/gzip');
    expect(inferAttachmentMimeType('archive.7z')).toBe('application/x-7z-compressed');
    expect(inferAttachmentMimeType('archive.rar')).toBe('application/vnd.rar');
    expect(inferAttachmentMimeType('voice.mp3')).toBe('audio/mpeg');
    expect(inferAttachmentMimeType('clip.mp4')).toBe('video/mp4');
    expect(inferAttachmentMimeType('app.sqlite')).toBe('application/vnd.sqlite3');

    expect(attachmentContentKindForFile('spec.doc')).toBe('document');
    expect(attachmentContentKindForFile('bundle.zip')).toBe('document');
    expect(isSupportedAttachmentMimeType('application/msword')).toBe(true);
    expect(isSupportedAttachmentMimeType('application/zip')).toBe(true);
    expect(ATTACHMENT_FILE_ACCEPT).toContain('.doc');
    expect(ATTACHMENT_FILE_ACCEPT).toContain('.docx');
    expect(ATTACHMENT_FILE_ACCEPT).toContain('.zip');

    // ZIP magic bytes keep .docx distinct from plain .zip
    const zipHeader = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00]);
    expect(inferAttachmentMimeType('report.docx', '', zipHeader)).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(inferAttachmentMimeType('download.bin', '', zipHeader)).toBe('application/zip');
  });
});

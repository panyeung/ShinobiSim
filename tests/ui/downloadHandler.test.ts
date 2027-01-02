import fc from 'fast-check';
import { afterEach, describe, expect, it } from 'vitest';

import {
  createBrowserSaveDownloadHandler,
  installSaveDownloadHandler,
  type BrowserDownloadEnv,
} from '../../src/ui/main';
import {
  deliverSaveDownload,
  estimateEnvelopePayloadBytes,
  registerSaveDownloadHandler,
  savesDownloadWired,
  type SaveDownloadHandler,
} from '../../src/ui/pages/saves';
import { serializeUiSaveEnvelope } from '../../src/ui/adapters/portable';

interface FakeAnchor {
  href: string;
  download: string;
  clickCount: number;
  click(): void;
}

interface RecordingEnv {
  readonly env: BrowserDownloadEnv;
  readonly events: string[];
  readonly blobs: Blob[];
  readonly anchors: FakeAnchor[];
}

function recordingEnv(options: { readonly clickThrows?: boolean } = {}): RecordingEnv {
  const events: string[] = [];
  const blobs: Blob[] = [];
  const anchors: FakeAnchor[] = [];
  let created = 0;
  const env: BrowserDownloadEnv = {
    createObjectURL(blob) {
      blobs.push(blob);
      created += 1;
      const url = `blob:m10/${created}`;
      events.push(`url:${url}`);
      return url;
    },
    revokeObjectURL(url) {
      events.push(`revoke:${url}`);
    },
    createAnchor() {
      const anchor: FakeAnchor = {
        href: '',
        download: '',
        clickCount: 0,
        click() {
          this.clickCount += 1;
          events.push('click');
          if (options.clickThrows === true) throw new Error('click failed');
        },
      };
      anchors.push(anchor);
      events.push('create');
      return anchor as unknown as HTMLAnchorElement;
    },
    mountAnchor() {
      events.push('mount');
    },
    unmountAnchor() {
      events.push('unmount');
    },
  };
  return { env, events, blobs, anchors };
}

/** Generated strings that survive UTF-8 round-trips (no lone surrogates). */
function safeText(maxLength: number): fc.Arbitrary<string> {
  const units = fc.oneof(
    fc.integer({ min: 0x20, max: 0x7e }),
    fc.integer({ min: 0x00a0, max: 0x2fff }),
    fc.integer({ min: 0x4e00, max: 0x9fff }),
  );
  return fc.array(units, { maxLength }).map((codes) => codes.map((code) => String.fromCodePoint(code)).join(''));
}

describe('M10 saves download: browser handler wiring', () => {
  afterEach(() => {
    registerSaveDownloadHandler(null);
  });

  it('property: hands arbitrary export text and file names to a JSON blob download (fast-check)', async () => {
    await fc.assert(
      fc.asyncProperty(safeText(60), safeText(400), async (fileName, text) => {
        const { env, events, blobs, anchors } = recordingEnv();
        const handler = createBrowserSaveDownloadHandler(env);
        handler(fileName, text);
        expect(blobs).toHaveLength(1);
        const blob = blobs[0]!;
        expect(blob.type).toBe('application/json');
        expect(await blob.text()).toBe(text);
        expect(anchors).toHaveLength(1);
        const anchor = anchors[0]!;
        expect(anchor.href).toBe('blob:m10/1');
        expect(anchor.download).toBe(fileName);
        expect(anchor.clickCount).toBe(1);
        expect(events).toEqual(['url:blob:m10/1', 'create', 'mount', 'click', 'unmount', 'revoke:blob:m10/1']);
      }),
      { numRuns: 60 },
    );
  });

  it('detaches the anchor and revokes the object URL when the click throws', () => {
    const { env, events } = recordingEnv({ clickThrows: true });
    const handler = createBrowserSaveDownloadHandler(env);
    expect(() => handler('a.shinobi-ui.json', '{}')).toThrow('click failed');
    expect(events).toEqual(['url:blob:m10/1', 'create', 'mount', 'click', 'unmount', 'revoke:blob:m10/1']);
  });

  it('installs the browser handler into saves and uninstalls it through the returned cleanup', () => {
    const { env } = recordingEnv();
    const registered: (SaveDownloadHandler | null)[] = [];
    const uninstall = installSaveDownloadHandler((handler) => {
      registered.push(handler);
      registerSaveDownloadHandler(handler);
    }, env);
    expect(registered).toHaveLength(1);
    expect(typeof registered[0]).toBe('function');
    expect(savesDownloadWired()).toBe(true);
    uninstall();
    expect(registered).toEqual([expect.any(Function), null]);
    expect(savesDownloadWired()).toBe(false);
  });
});

describe('M11 save download handoff: page delivery through the registered handler', () => {
  it('property: arbitrary M6/M9 envelopes are handed to the download handler exactly once (fast-check)', () => {
    const payloadArb = fc.uint8Array({ minLength: 1, maxLength: 64 });
    fc.assert(
      fc.property(
        fc.constantFrom<'m6' | 'm9'>('m6', 'm9'),
        safeText(20).filter((text) => text.trim().length > 0),
        payloadArb,
        (engine, rawLabel, payloadBytes) => {
          const label = rawLabel.trim().slice(0, 40) || '备份';
          const envelope = serializeUiSaveEnvelope({
            engine,
            label,
            sourceBranchLabel: '主线',
            payloadBytes,
          });
          const seen: { fileName: string; text: string }[] = [];
          const delivery = deliverSaveDownload(envelope, label, (fileName, text) => seen.push({ fileName, text }));
          expect(delivery.delivered).toBe(true);
          expect(delivery.chars).toBe(envelope.length);
          expect(delivery.payloadBytes).toBe(payloadBytes.byteLength);
          expect(estimateEnvelopePayloadBytes(envelope)).toBe(payloadBytes.byteLength);
          expect(seen).toHaveLength(1);
          expect(seen[0]?.text).toBe(envelope);
          expect(seen[0]?.fileName.endsWith('.shinobi-ui.json')).toBe(true);
        },
      ),
      { numRuns: 50 },
    );
  });

  it('reports a text-only delivery without invoking a handler when none is registered', () => {
    const delivery = deliverSaveDownload('{"payload":"e30="}', '备份', null);
    expect(delivery.delivered).toBe(false);
    expect(delivery.fileName).toBe('备份.shinobi-ui.json');
    expect(delivery.payloadBytes).toBe(2);
  });
});

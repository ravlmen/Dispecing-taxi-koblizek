import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadVoucherJpeg, voucherJpegFromPdf } from '../public/voucher-image.js';

function fixture({ pages = 1, blob = new Blob(['jpeg'], { type: 'image/jpeg' }), context = {} } = {}) {
  const calls = [];
  const canvas = {
    getContext: (...args) => { calls.push(['context', ...args]); return context; },
    toBlob: (callback, ...args) => { calls.push(['blob', ...args]); callback(blob); },
  };
  const task = {
    promise: Promise.resolve({
      numPages: pages,
      getPage: async (number) => {
        calls.push(['page', number]);
        return {
          getViewport: ({ scale }) => { calls.push(['scale', scale]); return { width: 2381.12, height: 1678.12 }; },
          render: (options) => { calls.push(['render', options]); return { promise: Promise.resolve() }; },
        };
      },
    }),
    destroy: async () => calls.push(['destroy']),
  };
  const pdfjs = { getDocument: (options) => { calls.push(['document', options]); return task; } };
  return { canvas, calls, pdfjs };
}

test('JPG uses the full original PDF page at high resolution and can be created repeatedly', async () => {
  const input = new Uint8Array([37, 80, 68, 70]);
  const f = fixture();
  for (let i = 0; i < 2; i++) {
    assert.equal((await voucherJpegFromPdf(input, f.pdfjs, () => f.canvas)).type, 'image/jpeg');
  }
  assert.equal(f.canvas.width, 2382);
  assert.equal(f.canvas.height, 1679);
  assert.equal(f.calls.filter(([name]) => name === 'destroy').length, 2);
  assert.deepEqual(f.calls.filter(([name]) => name === 'scale'), [['scale', 4], ['scale', 4]]);
  assert.deepEqual(f.calls.filter(([name]) => name === 'blob'), [
    ['blob', 'image/jpeg', 0.97], ['blob', 'image/jpeg', 0.97],
  ]);
  assert.deepEqual(f.calls[0][1].data, input);
  assert.equal(f.calls[0][1].isEvalSupported, false);
  assert.equal(f.calls.find(([name]) => name === 'render')[1].background, '#ffffff');
});

test('invalid page count and unsupported JPEG conversion fail explicitly and release the PDF', async () => {
  for (const [options, expected] of [
    [{ pages: 2 }, /jednu stránku/],
    [{ blob: null }, /nedokázal vytvořit JPG/],
    [{ blob: new Blob(['png'], { type: 'image/png' }) }, /nedokázal vytvořit JPG/],
    [{ context: null }, /nepodporuje vytvoření obrázku/],
  ]) {
    const f = fixture(options);
    await assert.rejects(voucherJpegFromPdf(new Uint8Array(), f.pdfjs, () => f.canvas), expected);
    assert.equal(f.calls.at(-1)[0], 'destroy');
  }
});

test('JPG download reports authorization and PDF retrieval errors', async (t) => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 401 }));
  await assert.rejects(downloadVoucherJpeg({ id: 'voucher/1' }), /Přihlášení vypršelo/);
  assert.equal(fetch.mock.calls[0].arguments[0], '/api/dispatch-staff/financial/vouchers/voucher%2F1/pdf');
  fetch.mock.mockImplementation(async () => new Response(null, { status: 404 }));
  await assert.rejects(downloadVoucherJpeg({ id: 'missing' }), /nepodařilo načíst/);
  fetch.mock.mockImplementation(async () => new Response('{}', { headers: { 'Content-Type': 'application/json' } }));
  await assert.rejects(downloadVoucherJpeg({ id: 'voucher' }), /nevrátil platné PDF/);
});

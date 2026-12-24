export async function voucherJpegFromPdf(data, pdfjs, createCanvas = () => document.createElement('canvas')) {
  const task = pdfjs.getDocument({ data: new Uint8Array(data), isEvalSupported: false });
  try {
    const pdf = await task.promise;
    if (pdf.numPages !== 1) throw new Error('Poukaz musí obsahovat právě jednu stránku.');
    const page = await pdf.getPage(1);
    const viewport = page.getViewport({ scale: 4 });
    const canvas = createCanvas();
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext('2d', { alpha: false });
    if (!context) throw new Error('Prohlížeč nepodporuje vytvoření obrázku.');
    await page.render({ canvasContext: context, viewport, background: '#ffffff' }).promise;
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.97));
    if (!blob || blob.type !== 'image/jpeg') throw new Error('Prohlížeč nedokázal vytvořit JPG obrázek.');
    return blob;
  } finally {
    await task.destroy();
  }
}

export async function downloadVoucherJpeg(voucher) {
  const response = await fetch(`/api/dispatch-staff/financial/vouchers/${encodeURIComponent(voucher.id)}/pdf`, {
    cache: 'no-store',
  });
  if (!response.ok) {
    throw new Error(response.status === 401
      ? 'Přihlášení vypršelo. Přihlaste se znovu.'
      : 'PDF poukazu se nepodařilo načíst. Zkuste to prosím znovu.');
  }
  if (!response.headers.get('content-type')?.toLowerCase().startsWith('application/pdf')) {
    throw new Error('Server nevrátil platné PDF poukazu.');
  }
  const pdfjs = await import('/vendor/pdfjs/pdf.min.mjs');
  pdfjs.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs';
  const blob = await voucherJpegFromPdf(await response.arrayBuffer(), pdfjs);
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url;
    link.download = `poukaz-${voucher.code || voucher.id}.jpg`;
    document.body.append(link);
    link.click();
    link.remove();
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}

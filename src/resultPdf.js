import { PDFDocument, PageSizes } from 'pdf-lib';

export async function createResultPdf(bytes) {
  const pdf = await PDFDocument.create();
  const [short, long] = PageSizes.Letter;
  const page = pdf.addPage([long, short]);
  const image = bytes[0] === 0xff && bytes[1] === 0xd8
    ? await pdf.embedJpg(bytes)
    : await pdf.embedPng(bytes);

  // The drawing already includes its margins and any title block.
  const { width, height } = image.scaleToFit(long, short);
  page.drawImage(image, {
    width, height,
    x: (long - width) / 2,
    y: (short - height) / 2,
  });
  return pdf.save();
}

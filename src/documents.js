'use strict';
// Generación de documentos Word (.docx) y PDF a partir de un borrador.
const { Document, Packer, Paragraph, TextRun, AlignmentType, Header, Footer } = require('docx');
const PDFDocument = require('pdfkit');

const isHeading = (line) => /^[A-ZÁÉÍÓÚÑ0-9 .,:;—\-()]{6,}$/.test(line.trim()) && line.trim() === line.trim().toUpperCase();

// `label`: leyenda de estado en el encabezado (p. ej. vista previa, generado por IA, aprobado por abogada).
async function toDocx({ title, body, firm, draft, label }) {
  const head = firm + (label ? ' — ' + label : draft ? ' — BORRADOR PENDIENTE DE REVISIÓN' : '');
  const warn = Boolean(draft || /VISTA PREVIA|SIN REVISIÓN/.test(label || ''));
  const paras = String(body).split('\n').map((line) => new Paragraph({
    spacing: { after: 120, line: 300 },
    alignment: isHeading(line) ? AlignmentType.LEFT : AlignmentType.JUSTIFIED,
    children: [new TextRun({ text: line, bold: isHeading(line), font: 'Arial', size: 22 })],
  }));
  const doc = new Document({
    creator: firm, title,
    sections: [{
      headers: { default: new Header({ children: [new Paragraph({ alignment: AlignmentType.RIGHT, children: [new TextRun({ text: head, size: 16, color: warn ? 'B00020' : '555555', font: 'Arial' })] })] }) },
      footers: { default: new Footer({ children: [new Paragraph({ alignment: AlignmentType.CENTER, children: [new TextRun({ text: 'Documento confidencial — protegido por secreto profesional', size: 14, color: '777777', font: 'Arial' })] })] }) },
      children: paras,
    }],
  });
  return Packer.toBuffer(doc);
}

function toPdf({ title, body, firm, draft, label }) {
  const head = firm + (label ? ' — ' + label : draft ? ' — BORRADOR PENDIENTE DE REVISIÓN' : '');
  const warn = Boolean(draft || /VISTA PREVIA|SIN REVISIÓN/.test(label || ''));
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'LETTER', margins: { top: 72, bottom: 72, left: 80, right: 80 }, info: { Title: title, Author: firm } });
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    doc.fontSize(8).fillColor(warn ? '#B00020' : '#555555').text(head, { align: 'right' });
    doc.moveDown(1.5).fillColor('#000000');
    for (const line of String(body).split('\n')) {
      if (!line.trim()) { doc.moveDown(0.5); continue; }
      doc.font(isHeading(line) ? 'Helvetica-Bold' : 'Helvetica').fontSize(11).text(line, { align: isHeading(line) ? 'left' : 'justify', lineGap: 2 });
    }
    doc.end();
  });
}

module.exports = { toDocx, toPdf };

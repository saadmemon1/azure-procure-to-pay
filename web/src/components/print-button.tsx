'use client';
// Browser print dialog: "Save as PDF" there is the download. No PDF library, nothing stored.
export function PrintButton() {
  return <button type="button" className="btn" onClick={() => window.print()}>Download PDF</button>;
}

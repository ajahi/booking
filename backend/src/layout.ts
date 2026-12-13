// Seat positions. A tier is a block of rows; `rowSizes` lists the seats in each row, front to back, and
// `firstRow` is the tier's first row in the whole hall (VIP starts at 0). Rows are lettered A, B, C... front to back
// and seats are numbered from 1 within the row, so seat number 8 of VIP is "A8" and the first GA seat is "H1".
// (Row letters, not seat letters: rows hold up to 38 seats, which would run past Z.)
const rowLetter = (r: number) => String.fromCharCode(65 + r);

export function seatLabel(firstRow: number, rowSizes: number[], seatNo: number): string {
  let n = seatNo;
  for (let i = 0; i < rowSizes.length; i++) {
    if (n < rowSizes[i]) return `${rowLetter(firstRow + i)}${n + 1}`;
    n -= rowSizes[i];
  }
  return `#${seatNo + 1}`; // tier has no row layout: fall back to the plain seat number
}

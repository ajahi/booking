import { Glyph, SeatButton, type SeatProps } from './Seat';

// To use your own office-chair icon: put it in frontend/public/icons/ and set this to '/icons/office-chair.svg'.
const ICON_FILE = '';

export const FrontRowIcon = () => (
  <Glyph file={ICON_FILE}>
    <rect x="8" y="2" width="8" height="8" rx="3" /><rect x="6" y="11" width="12" height="3" rx="1.5" /><rect x="11" y="14" width="2" height="4" />
    <rect x="5" y="18" width="14" height="2" rx="1" /><circle cx="5" cy="21" r="1.2" /><circle cx="12" cy="21" r="1.2" /><circle cx="19" cy="21" r="1.2" />
  </Glyph>
);

export const FrontRowSeat = (p: SeatProps) => <SeatButton {...p}><FrontRowIcon /></SeatButton>;

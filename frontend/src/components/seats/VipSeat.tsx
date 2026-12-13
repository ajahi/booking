import { Glyph, SeatButton, type SeatProps } from './Seat';

// To use your own armchair icon: put it in frontend/public/icons/ and set this to '/icons/armchair.svg'.
const ICON_FILE = '';

export const VipIcon = () => (
  <Glyph file={ICON_FILE}>
    <rect x="6" y="3" width="12" height="8" rx="3" /><rect x="2" y="9" width="4" height="9" rx="2" /><rect x="18" y="9" width="4" height="9" rx="2" />
    <rect x="6" y="12" width="12" height="5" rx="1" /><rect x="4" y="18" width="2" height="3" /><rect x="18" y="18" width="2" height="3" />
  </Glyph>
);

export const VipSeat = (p: SeatProps) => <SeatButton {...p}><VipIcon /></SeatButton>;
